import { fail, readDataInput, type InputOptions } from "../util/input.js";
import { boundedText } from "../util/format.js";
import {
  childPath,
  compactPath,
  definedEntries,
  expandPath,
  isContainer,
  pluralize,
  preview,
  ROOT_PATH,
  selectWithPaths,
  summary,
} from "../util/tree.js";

const INDENT = "  ";
const SIBLINGS_SHOWN = 5;
const DEFAULT_DEPTH = 1;
const DEFAULT_DESCEND_DEPTH = 30;

export interface OutlineOptions extends InputOptions {
  /** Levels to show. Default 1, or 30 with `descend`. */
  depth?: number;
  limit: number;
  offset: number;
  maxString: number;
  /** Keys to hide at every level. They don't count towards `limit`. */
  omit?: string[];
  /**
   * Instead of expanding everything, print one line per node and follow this key's array to its
   * first item, `depth` times. The other items are listed (up to 5) but not expanded. With children
   * sorted by time this follows the heaviest path. Ignores `limit` and `offset`.
   */
  descend?: string;
}

type PlainObject = Record<string, unknown>;

interface Settings {
  options: OutlineOptions;
  omit: ReadonlySet<string>;
}

const isPlainObject = (value: unknown): value is PlainObject => isContainer(value) && !Array.isArray(value);

function describe(value: unknown, inArray: boolean, { options, omit }: Settings) {
  if (isContainer(value)) {
    return inArray ? `${summary(value)}  ${preview(value, omit)}` : summary(value);
  }
  if (typeof value !== "string") {
    return String(value);
  }
  const text = JSON.stringify(value.slice(0, options.maxString));
  return value.length > options.maxString ? `${text}… (${value.length} chars)` : text;
}

function appendEntries(
  lines: string[],
  value: unknown,
  path: string,
  depth: number,
  offset: number,
  indent: string,
  settings: Settings,
) {
  if (!isContainer(value) || depth === 0) {
    return;
  }
  const isArray = Array.isArray(value);
  const entries = definedEntries(value).filter(([key]) => isArray || !settings.omit.has(key));
  const { limit } = settings.options;

  for (const [key, child] of entries.slice(offset, offset + limit)) {
    const childPathString = childPath(path, key, isArray);
    lines.push(`${indent}${compactPath(childPathString)} ${describe(child, isArray, settings)}`.trimEnd());
    appendEntries(lines, child, childPathString, depth - 1, 0, indent + INDENT, settings);
  }

  const remaining = entries.length - (offset + limit);
  if (remaining > 0) {
    const unit = pluralize(remaining, isArray ? "item" : "key");
    lines.push(`${indent}… ${remaining} more ${unit} (path ${compactPath(path)}, offset ${offset + limit})`);
  }
}

function describeFields(node: PlainObject, settings: Settings) {
  return definedEntries(node)
    .filter(([key]) => !settings.omit.has(key))
    .map(([key, value]) => `${key}=${describe(value, false, settings)}`)
    .join(" ");
}

/**
 * Prints `node`, then the first item of its `descend` array and so on for `framesLeft` nodes,
 * with the other items at each level listed beside it under their own paths. Returns the path of the last node.
 */
function appendChain(
  lines: string[],
  node: PlainObject,
  label: string,
  framesLeft: number,
  indent: string,
  path: string,
  descend: string,
  settings: Settings,
): string {
  lines.push(`${indent}${label}  ${describeFields(node, settings)}`);

  const items = node[descend];
  if (framesLeft <= 1 || !Array.isArray(items) || items.length === 0) {
    return path;
  }

  const itemPath = (index: number) => `${path}.${descend}[${index}]`;
  const lastPath = appendChain(
    lines,
    items[0],
    `.${descend}[0]`,
    framesLeft - 1,
    indent + INDENT,
    itemPath(0),
    descend,
    settings,
  );

  const siblingsEnd = Math.min(items.length, SIBLINGS_SHOWN + 1);
  for (let i = 1; i < siblingsEnd; i++) {
    if (isPlainObject(items[i])) {
      lines.push(`${indent}${INDENT}${compactPath(itemPath(i))}  ${describeFields(items[i], settings)}`);
    }
  }
  if (items.length > siblingsEnd) {
    lines.push(`${indent}${INDENT}… ${items.length - siblingsEnd} more siblings not shown`);
  }
  return lastPath;
}

/** Throws unless `target` has a `descend` list of objects, or an empty one, to follow. */
function checkDescend(target: unknown, descend: string, path: string): asserts target is PlainObject {
  const items = isPlainObject(target) ? target[descend] : undefined;
  if (!Array.isArray(items) || (items.length > 0 && !isPlainObject(items[0]))) {
    throw new Error(`descend needs ${path} to have a list of objects called "${descend}", such as a thread's children`);
  }
}

/** The outline text of the single value at `path`. Throws if `path` doesn't match exactly one value. */
export async function outlineText(
  idOrFile: string,
  path: string = ROOT_PATH,
  options: OutlineOptions,
): Promise<string> {
  const matches = selectWithPaths(await readDataInput(idOrFile, options), path);
  if (matches.length !== 1) {
    throw new Error(`${path} must match exactly one value, it matched ${matches.length}`);
  }

  const [{ path: label, value: target }] = matches;
  const fullPath = expandPath(label);
  const settings = { options, omit: new Set(options.omit) };
  const lines: string[] = [];
  const { descend, offset } = options;

  if (descend !== undefined) {
    checkDescend(target, descend, label);
    const depth = options.depth ?? DEFAULT_DESCEND_DEPTH;
    const lastPath = appendChain(lines, target, label, depth, "", fullPath, descend, settings);
    lines.push(`path of the deepest frame shown: ${compactPath(lastPath)}`);
  } else {
    lines.push(`${label} ${describe(target, false, settings)}`);
    appendEntries(lines, target, fullPath, options.depth ?? DEFAULT_DEPTH, offset, INDENT, settings);
  }
  return boundedText(lines, "lower depth or limit, or outline a deeper path");
}

export async function outline(idOrFile: string, path: string = ROOT_PATH, options: OutlineOptions) {
  try {
    console.log(await outlineText(idOrFile, path, options));
  } catch (err) {
    fail(err);
  }
}
