import { JSONPath } from "jsonpath-plus";

export const ROOT_PATH = "$";
const PREVIEW_MAX_FIELDS = 3;

/** The JSONPath of a child of `parent`, e.g. `$.threads[1]` or `$['odd key']`. */
export function childPath(parent: string, key: string, parentIsArray: boolean) {
  if (parentIsArray) {
    return `${parent}[${key}]`;
  }
  if (/^[A-Za-z_$][\w$]*$/.test(key)) {
    return `${parent}.${key}`;
  }
  return `${parent}['${key.replace(/[\\']/g, "\\$&")}']`;
}

// each also matches quoted keys, so that steps written inside one are left alone
const QUOTED_KEY = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/.source;
const REPEATED_CHILD_STEPS = new RegExp(`(${QUOTED_KEY})|(\\.children\\[\\d+\\])\\2+`, "g");
const COUNTED_CHILD_STEP = new RegExp(`(${QUOTED_KEY})|(\\.children\\[\\d+\\])\\{(\\d+)\\}`, "g");
const MAX_STEPS = 10_000;
const MAX_MATCHES = 300_000;

/**
 * Shortens repeated `.children[i]` steps, which make paths into stack traces very long:
 * `.children[0]{3}` stands for `.children[0].children[0].children[0]`.
 */
export function compactPath(path: string) {
  return path.replace(REPEATED_CHILD_STEPS, (run, quoted: string | undefined, step: string) =>
    quoted ? run : `${step}{${run.length / step.length}}`,
  );
}

/** The full JSONPath of a path shortened by {@link compactPath}. Other paths are returned as they are. */
export function expandPath(path: string) {
  let steps = 0;
  return path.replace(COUNTED_CHILD_STEP, (match, quoted: string | undefined, step: string, count: string) => {
    if (quoted) {
      return match;
    }
    steps += Number(count);
    if (Number(count) < 1 || steps > MAX_STEPS) {
      throw new Error(`{n} counts must be at least 1 and add up to at most ${MAX_STEPS}`);
    }
    return step.repeat(Number(count));
  });
}

export const isContainer = (value: unknown): value is object => typeof value === "object" && value !== null;

/** The entries of an object or list. Fields the report doesn't have are decoded as undefined: those are left out. */
export const definedEntries = (value: object) => Object.entries(value).filter(([, item]) => item !== undefined);

export const size = (value: object) => (Array.isArray(value) ? value.length : definedEntries(value).length);

export const pluralize = (count: number, word: string) => (count === 1 ? word : `${word}s`);

export function summary(value: object) {
  const count = size(value);
  const formatted = count.toLocaleString();
  return Array.isArray(value)
    ? `[${formatted} ${pluralize(count, "item")}]`
    : `{${formatted} ${pluralize(count, "key")}}`;
}

const isIdentifier = (key: string) =>
  key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s_-]+/)
    .some((word) => word === "id" || word === "name");

const showField = (key: string, value: unknown) =>
  `${key}=${typeof value === "string" ? JSON.stringify(value) : value}`;

/** A short summary of an object: its first few identifying fields (id, name...), then `time` if it has one. */
export function preview(value: object, omit?: ReadonlySet<string>) {
  const fields = Object.entries(value)
    .filter(
      ([key, field]) => !omit?.has(key) && isIdentifier(key) && !isContainer(field) && field != null && field !== "",
    )
    .slice(0, PREVIEW_MAX_FIELDS)
    .map(([key, field]) => showField(key, field));

  const { time } = value as { time?: unknown };
  if (typeof time === "number" && !omit?.has("time")) {
    fields.push(showField("time", time));
  }
  return fields.join(" ");
}

const PATH_STEP = /\.([A-Za-z_$][\w$]*)|\[(\d+)\]|\['((?:\\.|[^'\\])*)'\]|\["((?:\\.|[^"\\])*)"\]/y;

/**
 * The keys of a path that names exactly one value, like `$.threads[0]['odd;key']`, or undefined
 * for anything more. jsonpath-plus can't look up keys containing characters such as `;`.
 */
export function pathKeys(path: string) {
  if (!path.startsWith(ROOT_PATH)) {
    return undefined;
  }
  const keys: string[] = [];
  PATH_STEP.lastIndex = ROOT_PATH.length;
  while (PATH_STEP.lastIndex < path.length) {
    const step = PATH_STEP.exec(path);
    if (!step) {
      return undefined;
    }
    const [, name, index, singleQuoted, doubleQuoted] = step;
    keys.push(name ?? index ?? (singleQuoted ?? doubleQuoted).replace(/\\(.)/g, "$1"));
  }
  return keys;
}

function walk(data: object, keys: string[]) {
  let value: unknown = data;
  let path = ROOT_PATH;
  for (const key of keys) {
    if (!isContainer(value) || !Object.hasOwn(value, key) || (value as Record<string, unknown>)[key] === undefined) {
      return [];
    }
    path = childPath(path, key, Array.isArray(value));
    value = (value as Record<string, unknown>)[key];
  }
  return [{ path, value }];
}

/** Rewrites a path like `$['threads'][0]['name']` as `$.threads[0].name`, which is much shorter. */
function shortenPath(path: string) {
  let shortened = ROOT_PATH;
  for (const [, key, index] of path.matchAll(/\['((?:[^'\\]|\\.)*)'\]|\[(\d+)\]/g)) {
    shortened =
      index !== undefined
        ? childPath(shortened, index, true)
        : childPath(shortened, key.replace(/\\(.)/g, "$1"), false);
  }
  return shortened;
}

/** jsonpath-plus accepts paths like `$[` and returns nonsense for them. */
function hasUnpairedBrackets(path: string) {
  const unquoted = path.replace(new RegExp(QUOTED_KEY, "g"), "");
  return unquoted.split("[").length !== unquoted.split("]").length;
}

function evaluate(data: object, path: string) {
  if (hasUnpairedBrackets(path)) {
    throw new Error(`invalid JSONPath ${path}: a bracket is missing`);
  }
  let matches = 0;
  const tooMany = new Error(
    `${path} matches more than ${MAX_MATCHES} values. Narrow it, e.g. start from one thread or name a key`,
  );
  // stops the search while it runs, as collecting every match can use up all the memory
  const countMatch = () => {
    if (++matches > MAX_MATCHES) {
      throw tooMany;
    }
  };
  try {
    const options = { path, json: data, wrap: true, eval: false as const, resultType: "all" as const };
    const found = JSONPath({ ...options, callback: countMatch }) as {
      path: string;
      value: unknown;
    }[];
    return found.map((entry) => ({ path: shortenPath(entry.path), value: entry.value }));
  } catch (err) {
    if (err === tooMany) {
      throw err;
    }
    if (path.includes("?(") || path.includes("?@") || path.includes("[(")) {
      throw new Error(`${path} uses a filter or script expression, which is not supported. Use match to filter`);
    }
    throw new Error(`invalid JSONPath ${path}`);
  }
}

/** Every value matching the JSONPath expression, with the path it was found at (empty if nothing matches). */
export function selectWithPaths(data: object, path: string): { path: string; value: unknown }[] {
  const expanded = expandPath(path);
  const keys = pathKeys(expanded);
  const found = keys ? walk(data, keys) : evaluate(data, expanded);
  return found
    .filter((entry) => entry.value !== undefined)
    .map((entry) => ({ path: compactPath(entry.path), value: entry.value }));
}

/** Like {@link selectWithPaths}, without the paths. */
export const select = (data: object, path: string) => selectWithPaths(data, path).map((entry) => entry.value);
