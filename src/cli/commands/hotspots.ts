import { boundedText, formatNumber, percentOf } from "../util/format.js";
import { fail, readDataInput, type InputOptions } from "../util/input.js";
import { heapHotspotsText, packageOf } from "../util/heap.js";
import { childPath, compactPath, expandPath, pathKeys } from "../util/tree.js";
import type { SparkData } from "../../index.js";

export type Metric = "self" | "total";
export type GroupBy = "method" | "class" | "package" | "source";

export interface HotspotsQuery {
  /** Only this thread (by name). Default: all threads combined. */
  thread?: string;
  /** What to rank by. Default: self. */
  by?: Metric;
  /** How to group frames. Default: method. */
  groupBy?: GroupBy;
  /** Only groups whose name contains this text, ignoring case. */
  contains?: string;
  /** Only the frame at this path and what it calls. Can't be combined with `thread`. */
  path?: string;
}

export interface HotspotsOptions extends InputOptions, HotspotsQuery {
  /** How many rows. Default: 10. */
  top?: number;
  /** Also print the path where each group is heaviest. */
  paths?: boolean;
  /** Also print the call chains leading into each group, this many callers long. */
  callers?: number;
}

interface SamplerNode {
  name?: string;
  className?: string;
  methodName?: string;
  methodDesc?: string;
  lineNumber?: number;
  time?: number;
  children?: SamplerNode[];
  childrenRefs?: number[];
}

interface SourceMaps {
  classSources: Record<string, string>;
  methodSources: Record<string, string>;
  lineSources: Record<string, string>;
}

interface Sampler extends Partial<SourceMaps> {
  threads: SamplerNode[];
  metadata?: { samplerMode?: number };
}

/** Where to start walking: `container`'s children are the first frames visited. */
interface Root {
  container: SamplerNode;
  time: number;
  /** The frames above the ones visited, outermost first. */
  ancestors: SamplerNode[];
  /** Turns indexes below `container` into indexes from `$.threads`. */
  toFullPath: (indexPath: readonly number[]) => number[];
}

interface GroupStats {
  self: number;
  total: number;
  heaviestTime: number;
  /** Indexes from `$.threads` down to the heaviest frame of the group: thread, then child, child... */
  heaviestPath: number[];
}

interface Row extends GroupStats {
  group: string;
}

const UNKNOWN_SOURCE = "(no source)";
const NOT_A_SOURCE = new Set(["minecraft", "java"]);
const DEFAULT_TOP = 10;
const MAX_TOP = 50;
const MAX_THREAD_NAMES_LISTED = 10;
const ALLOCATION_SAMPLER_MODE = 1;
const MAX_THREAD_PATHS_LISTED = 3;
const MAX_CALLERS = 20;
const CALL_CHAINS_SHOWN = 3;
const SMALLEST_CHAIN_SHARE = 0.01;

const timeOf = (node: SamplerNode) => node.time ?? 0;
const childrenOf = (node: SamplerNode) => node.children ?? [];

const selfTimeOf = (node: SamplerNode) =>
  Math.max(0, timeOf(node) - childrenOf(node).reduce((sum, child) => sum + timeOf(child), 0));

/** The source (usually a plugin or mod) of a frame, most specific map first, as the spark viewer works it out. */
function sourceOf(frame: SamplerNode, sources: SourceMaps) {
  const { className, methodName, methodDesc, lineNumber } = frame;
  if (!className) {
    return UNKNOWN_SOURCE;
  }
  const source =
    (methodName && methodDesc ? sources.methodSources[`${className};${methodName};${methodDesc}`] : undefined) ??
    (lineNumber ? sources.lineSources[`${className};${lineNumber}`] : undefined) ??
    sources.classSources[className];
  return source && !NOT_A_SOURCE.has(source) ? source : UNKNOWN_SOURCE;
}

function groupOf(frame: SamplerNode, groupBy: GroupBy, sources: SourceMaps) {
  const className = frame.className ?? "(unknown)";
  switch (groupBy) {
    case "method":
      return `${className}.${frame.methodName ?? "(unknown)"}`;
    case "class":
      return className;
    case "package":
      return packageOf(className);
    case "source":
      return sourceOf(frame, sources);
  }
}

/**
 * Walks every frame below `root`, depth first. `enter` is called for each frame with its index path
 * from `root`, and whatever it returns is handed to `exit` once the frame's callees are done.
 * Avoids recursion because stack traces can be very deep.
 */
function visitFrames<T>(
  root: SamplerNode,
  enter: (frame: SamplerNode, indexPath: readonly number[]) => T,
  exit: (entered: T) => void,
) {
  const indexPath: number[] = [];
  const open: { node: SamplerNode; nextChild: number; entered?: T }[] = [{ node: root, nextChild: 0 }];

  while (open.length > 0) {
    const current = open[open.length - 1];
    const children = childrenOf(current.node);

    if (current.nextChild < children.length) {
      const index = current.nextChild++;
      indexPath.push(index);
      open.push({ node: children[index], nextChild: 0, entered: enter(children[index], indexPath) });
    } else {
      open.pop();
      if (open.length > 0) {
        indexPath.pop();
        exit(current.entered as T);
      }
    }
  }
}

function selectThreadIndexes(threads: SamplerNode[], name: string | undefined) {
  const all = threads.map((_, index) => index);
  if (name === undefined) {
    return all;
  }
  const named = all.filter((index) => threads[index].name === name);
  if (named.length === 0) {
    const names = [...new Set(threads.map((thread) => `"${thread.name}"`))].slice(0, MAX_THREAD_NAMES_LISTED);
    throw new Error(`no thread named "${name}". Threads include ${names.join(", ")}`);
  }
  return named;
}

const threadRoot = (threads: SamplerNode[], index: number): Root => ({
  container: threads[index],
  time: timeOf(threads[index]),
  ancestors: [],
  toFullPath: (indexPath) => [index, ...indexPath],
});

/** The thread and child indexes of a path like `$.threads[0].children[1]`, or undefined if it isn't one. */
function frameIndexes(path: string) {
  const keys = pathKeys(expandPath(path)) ?? [];
  const expectedKeys = keys.length > 0 && keys.length % 2 === 0;
  const isFramePath = keys.every((key, i) =>
    i % 2 === 0 ? key === (i === 0 ? "threads" : "children") : /^\d+$/.test(key),
  );
  return expectedKeys && isFramePath ? keys.filter((_, i) => i % 2 === 1).map(Number) : undefined;
}

function subtreeRoot(threads: SamplerNode[], path: string): Root {
  const indexes = frameIndexes(path);
  if (!indexes) {
    throw new Error(`path must lead to a thread or a stack frame, e.g. $.threads[0].children[0]{5}, not ${path}`);
  }

  const frames: SamplerNode[] = [];
  let node: SamplerNode | undefined = threads[indexes[0]];
  for (const index of indexes.slice(1)) {
    node = node && childrenOf(node)[index];
    if (node) {
      frames.push(node);
    }
  }
  if (!node) {
    throw new Error(`no frame at ${path}`);
  }
  if (indexes.length === 1) {
    return threadRoot(threads, indexes[0]);
  }
  return {
    container: { children: [node] },
    time: timeOf(node),
    ancestors: frames.slice(0, -1),
    toFullPath: (indexPath) => [...indexes, ...indexPath.slice(1)],
  };
}

/**
 * Calls `visit` for every frame below the roots. `isOutermost` is true when no frame above it belongs to
 * the same group, so counting only those doesn't count recursion and nested frames of one group twice.
 */
function visitGroups(
  roots: Root[],
  groupFrame: (frame: SamplerNode) => string,
  visit: (frame: SamplerNode, group: string, isOutermost: boolean, indexPath: readonly number[], root: Root) => void,
  leave: () => void = () => {},
) {
  for (const root of roots) {
    const openFramesPerGroup = new Map<string, number>();

    visitFrames(
      root.container,
      (frame, indexPath) => {
        const group = groupFrame(frame);
        const openFrames = openFramesPerGroup.get(group) ?? 0;
        openFramesPerGroup.set(group, openFrames + 1);
        visit(frame, group, openFrames === 0, indexPath, root);
        return group;
      },
      (group) => {
        openFramesPerGroup.set(group, openFramesPerGroup.get(group)! - 1);
        leave();
      },
    );
  }
}

/** Self time is the time spent in a frame itself, so it adds up across frames. Total time includes callees. */
function collectGroupStats(roots: Root[], groupFrame: (frame: SamplerNode) => string) {
  const stats = new Map<string, GroupStats>();

  visitGroups(roots, groupFrame, (frame, group, isOutermost, indexPath, root) => {
    let groupStats = stats.get(group);
    if (!groupStats) {
      groupStats = { self: 0, total: 0, heaviestTime: -1, heaviestPath: [] };
      stats.set(group, groupStats);
    }

    groupStats.self += selfTimeOf(frame);
    if (isOutermost) {
      groupStats.total += timeOf(frame);
    }
    if (timeOf(frame) > groupStats.heaviestTime) {
      groupStats.heaviestTime = timeOf(frame);
      groupStats.heaviestPath = root.toFullPath(indexPath);
    }
  });
  return stats;
}

/** A frame as a short name, without the package, plus its source if it has one. */
function callerName(frame: SamplerNode, sources: SourceMaps) {
  const className = (frame.className ?? "(unknown)").replace(/^(?:[a-z_]\w*\.)+(?=[A-Z])/, "");
  const owner = sourceOf(frame, sources);
  const name = `${className}.${frame.methodName ?? "(unknown)"}`;
  return owner === UNKNOWN_SOURCE ? name : `${name} [${owner}]`;
}

/** For each wanted group, how much of its total time was reached through each chain of nearest callers. */
function collectCallers(
  roots: Root[],
  groupFrame: (frame: SamplerNode) => string,
  wanted: ReadonlySet<string>,
  length: number,
  sources: SourceMaps,
) {
  const chains = new Map<string, Map<string, number>>();

  for (const root of roots) {
    const callStack = root.ancestors.map((frame) => callerName(frame, sources));

    visitGroups(
      [root],
      groupFrame,
      (frame, group, isOutermost) => {
        if (isOutermost && wanted.has(group)) {
          const chain = callStack.slice(-length).reverse().join(" < ") || "(start of thread)";
          const groupChains = chains.get(group) ?? new Map<string, number>();
          groupChains.set(chain, (groupChains.get(chain) ?? 0) + timeOf(frame));
          chains.set(group, groupChains);
        }
        callStack.push(callerName(frame, sources));
      },
      () => callStack.pop(),
    );
  }
  return chains;
}

function rankGroups(stats: Map<string, GroupStats>, by: Metric): Row[] {
  const other = by === "self" ? "total" : "self";
  return [...stats.entries()]
    .map(([group, groupStats]) => ({ group, ...groupStats }))
    .sort((a, b) => b[by] - a[by] || b[other] - a[other]);
}

function pathOf([threadIndex, ...childIndexes]: number[]) {
  let path = `$.threads[${threadIndex}]`;
  for (const index of childIndexes) {
    path = childPath(childPath(path, "children", false), String(index), true);
  }
  return compactPath(path);
}

export const isAllocationProfile = (sampler: Sampler) => sampler.metadata?.samplerMode === ALLOCATION_SAMPLER_MODE;

/** The data as a sampler profile with its stack trace trees. Throws if it isn't one. */
function asSampler(data: SparkData): Sampler {
  const { threads } = data as Partial<Sampler>;
  if (data.type !== "sampler" || !Array.isArray(threads)) {
    throw new Error("this needs a sampler profile or heap summary with its data, not a health report or metadata only");
  }
  if (threads.some((thread) => thread.childrenRefs?.length)) {
    throw new Error("this needs normalized data, so don't use --no-normalize");
  }
  return data as unknown as Sampler;
}

/** Every group of stack frames in the chosen threads or subtree, heaviest first. */
function rankHotspots(sampler: Sampler, query: HotspotsQuery) {
  const { thread, path, by = "self", groupBy = "method", contains } = query;
  const { threads, classSources = {}, methodSources = {}, lineSources = {} } = sampler;
  const sources = { classSources, methodSources, lineSources };
  if (thread !== undefined && path !== undefined) {
    throw new Error("use thread or path, not both");
  }

  const threadIndexes = path === undefined ? selectThreadIndexes(threads, thread) : [];
  const roots =
    path === undefined ? threadIndexes.map((index) => threadRoot(threads, index)) : [subtreeRoot(threads, path)];
  const totalTime = roots.reduce((sum, root) => sum + root.time, 0);
  const groupFrame = (frame: SamplerNode) => groupOf(frame, groupBy, sources);

  const rows = rankGroups(collectGroupStats(roots, groupFrame), by).filter(
    (row) => contains === undefined || row.group.toLowerCase().includes(contains.toLowerCase()),
  );
  const callersOf = (shown: Row[], length: number) =>
    collectCallers(roots, groupFrame, new Set(shown.map((row) => row.group)), length, sources);

  return { rows, threadIndexes, totalTime, callersOf };
}

function describeScope({ thread, path }: HotspotsQuery, threadIndexes: number[]) {
  if (path !== undefined) {
    return `subtree at ${compactPath(expandPath(path))}`;
  }
  if (thread === undefined) {
    return `${threadIndexes.length} ${threadIndexes.length === 1 ? "thread" : "threads"}`;
  }
  const paths = threadIndexes.slice(0, MAX_THREAD_PATHS_LISTED).map((index) => pathOf([index]));
  return `thread "${thread}" at ${paths.join(", ")}`;
}

const SOURCE_NOTE =
  `source is the owner of the code, usually a plugin or mod; "${UNKNOWN_SOURCE}" is all other code. ` +
  "Totals include callees, so they overlap when sources call each other";

function formatCallers(chains: Map<string, number>, rowTotal: number) {
  return [...chains.entries()]
    .sort(([, a], [, b]) => b - a)
    .filter(([, time]) => time >= rowTotal * SMALLEST_CHAIN_SHARE)
    .slice(0, CALL_CHAINS_SHOWN)
    .map(([chain, time]) => `${percentOf(time, rowTotal).padStart(6)} of it: < ${chain}`);
}

function formatRows(
  rows: Row[],
  groupBy: GroupBy,
  totalTime: number,
  showPaths = false,
  callers?: Map<string, Map<string, number>>,
) {
  const selfWidth = Math.max("self".length, ...rows.map((row) => formatNumber(row.self).length));
  const totalWidth = Math.max("total".length, ...rows.map((row) => formatNumber(row.total).length));

  const lines = [`${"self".padStart(selfWidth)}   self%  ${"total".padStart(totalWidth)}  total%  ${groupBy}`];
  for (const row of rows) {
    const self = formatNumber(row.self).padStart(selfWidth);
    const selfPercent = percentOf(row.self, totalTime).padStart(6);
    const total = formatNumber(row.total).padStart(totalWidth);
    const totalPercent = percentOf(row.total, totalTime).padStart(6);
    lines.push(`${self}  ${selfPercent}  ${total}  ${totalPercent}  ${row.group}`);
    if (showPaths) {
      lines.push(`${" ".repeat(selfWidth)}  at ${pathOf(row.heaviestPath)}`);
    }
    const chains = callers?.get(row.group);
    if (chains) {
      lines.push(...formatCallers(chains, row.total).map((line) => `${" ".repeat(selfWidth)}  ${line}`));
    }
  }
  return lines;
}

/** Heap summaries have no stack traces, so options about them would silently do nothing. */
function checkHeapOptions({ thread, path, by, callers, paths, groupBy }: HotspotsOptions) {
  const hasStackOption = [thread, path, by, callers].some((option) => option !== undefined) || paths;
  if (hasStackOption || (groupBy !== undefined && groupBy !== "package")) {
    throw new Error("heap summaries only take group by package, contains and top");
  }
}

/** Ranks what takes the most time in a sampler profile, or the most memory in a heap summary. */
export async function hotspotsText(idOrFile: string, options: HotspotsOptions): Promise<string> {
  const data = await readDataInput(idOrFile, options);
  const top = Math.min(MAX_TOP, Math.max(1, options.top ?? DEFAULT_TOP));
  if (data.type === "heap") {
    checkHeapOptions(options);
    return heapHotspotsText(data, { ...options, top });
  }

  const sampler = asSampler(data);
  const by = options.by ?? "self";
  const groupBy = options.groupBy ?? "method";
  const { rows, threadIndexes, totalTime, callersOf } = rankHotspots(sampler, options);
  const shown = rows.slice(0, top);
  const callers = options.callers ? callersOf(shown, Math.min(MAX_CALLERS, options.callers)) : undefined;

  const unit = isAllocationProfile(sampler) ? " bytes allocated" : "";
  const matching = options.contains === undefined ? "" : ` matching "${options.contains}"`;

  const lines = [
    `${describeScope(options, threadIndexes)} (total ${formatNumber(totalTime)}${unit}, percentages are of this), ` +
      `ranked by ${by} time, grouped by ${groupBy}, top ${shown.length} of ${rows.length}${matching}`,
    ...(groupBy === "source" ? [SOURCE_NOTE] : []),
    ...(callers ? [`"<" reads "called by": the heaviest chains leading into each row`] : []),
    ...formatRows(shown, groupBy, totalTime, options.paths, callers),
  ];
  return boundedText(lines, "lower top or callers");
}

export async function hotspots(idOrFile: string, options: HotspotsOptions) {
  try {
    console.log(await hotspotsText(idOrFile, options));
  } catch (err) {
    fail(err);
  }
}
