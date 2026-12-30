import { fail, readDataInput, type InputOptions } from "../util/input.js";
import { jsonText } from "../util/format.js";
import {
  childPath,
  compactPath,
  definedEntries,
  expandPath,
  isContainer,
  selectWithPaths,
  summary,
} from "../util/tree.js";

export type QueryOptions = InputOptions & {
  pretty?: boolean;
  maxBytes?: number;
  /** Keep only these keys of each matched object (also of objects inside matched arrays). */
  fields?: string[];
  /**
   * Keep only matched objects whose `key` equals (`key=value`), starts with (`key^=value`)
   * or contains (`key*=value`) the value. Results then come with their paths.
   */
  match?: string;
  /** Sort matched objects by this numeric key, largest first. Results then come with their paths. */
  sortBy?: string;
  /** With `match` or `sortBy`: the most results to return. Default 50. */
  limit?: number;
};

type PlainObject = Record<string, unknown>;
type Found = { path: string; value: unknown };

const DEFAULT_SEARCH_LIMIT = 50;
const LARGEST_PARTS_SHOWN = 5;
const MATCH_PATTERN = /^([^=^*]+)(\^=|\*=|=)(.*)$/;

const isPlainObject = (value: unknown): value is PlainObject => isContainer(value) && !Array.isArray(value);

function pickFields(value: unknown, fields: string[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => pickFields(item, fields));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  return Object.fromEntries(fields.filter((field) => field in value).map((field) => [field, value[field]]));
}

function parseMatch(expression: string): (object: PlainObject) => boolean {
  const parsed = MATCH_PATTERN.exec(expression);
  if (!parsed) {
    throw new Error(`invalid match "${expression}", use key=value, key^=value or key*=value`);
  }
  const [, key, operator, expected] = parsed;

  return (object) => {
    const actual = object[key];
    if (actual === undefined || isContainer(actual)) {
      return false;
    }
    const text = String(actual);
    switch (operator) {
      case "^=":
        return text.startsWith(expected);
      case "*=":
        return text.includes(expected);
      default:
        return text === expected;
    }
  };
}

function explainNoMatch(jsonpath: string) {
  if (/\[\s*['"][^'"\]]+['"]\s*,/.test(jsonpath)) {
    return `no match for ${jsonpath}. Multi-key brackets are not supported: select the objects, then pick keys with fields`;
  }
  return `no match for ${jsonpath}`;
}

function findMatches(data: object, jsonpath: string): Found[] {
  const found = selectWithPaths(data, jsonpath);
  if (found.length === 0) {
    throw new Error(explainNoMatch(jsonpath));
  }
  return found;
}

/** The matches of `jsonpath`, where a single matched list stands for its items. */
function findCandidates(data: object, jsonpath: string): Found[] {
  const found = findMatches(data, jsonpath);
  if (found.length === 1 && Array.isArray(found[0].value)) {
    const [{ path, value: items }] = found;
    return items.map((value, index) => ({ path: compactPath(`${expandPath(path)}[${index}]`), value }));
  }
  return found;
}

/** The plain values of an object, which stay small however big the object is. */
const scalarKeys = (object: PlainObject) => Object.keys(object).filter((key) => !isContainer(object[key]));

/** Throws if fields were asked for and no object has any of them, which is a typo rather than a result. */
function checkFields(values: unknown[], fields: string[]) {
  const objects = values.flatMap((value) => (Array.isArray(value) ? value : [value])).filter(isPlainObject);
  if (objects.length && !objects.some((object) => fields.some((field) => object[field] !== undefined))) {
    const keys = Object.keys(objects[0]).join(", ");
    throw new Error(`nothing has ${fields.map((field) => `"${field}"`).join(" or ")}. Keys here: ${keys}`);
  }
}

function searchObjects(data: object, jsonpath: string, options: QueryOptions) {
  const matches = options.match === undefined ? () => true : parseMatch(options.match);
  const candidates = findCandidates(data, jsonpath);
  const objects = candidates.filter((found): found is { path: string; value: PlainObject } =>
    isPlainObject(found.value),
  );
  if (candidates.length > 0 && objects.length === 0) {
    throw new Error(`match and sortBy work on objects, and ${jsonpath} selects none`);
  }
  const matching = objects.filter((found) => matches(found.value));

  const { sortBy, fields } = options;
  if (sortBy !== undefined) {
    const weightOf = ({ value }: { value: PlainObject }) =>
      typeof value[sortBy] === "number" ? value[sortBy] : -Infinity;
    if (matching.length && matching.every((found) => weightOf(found) === -Infinity)) {
      throw new Error(`none of the matches has a number called "${sortBy}" to sort by`);
    }
    matching.sort((a, b) => weightOf(b) - weightOf(a));
  }

  const shown = matching.slice(0, options.limit ?? DEFAULT_SEARCH_LIMIT);
  if (fields?.length) {
    checkFields(
      shown.map((found) => found.value),
      fields,
    );
  }
  const results = shown.map(({ path, value }) => {
    return { ...(pickFields(value, fields?.length ? fields : scalarKeys(value)) as PlainObject), path };
  });
  return { total: matching.length, shown: results.length, results };
}

const byteLength = (value: unknown, pretty?: boolean) => Buffer.byteLength(jsonText(value, pretty));

function describeContents(result: unknown) {
  if (!isContainer(result)) {
    return "";
  }
  const largest = Object.entries(result)
    .map(([key, value]) => ({ key, bytes: byteLength(value) }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, LARGEST_PARTS_SHOWN)
    .map(({ key, bytes }) => `${Array.isArray(result) ? `[${key}]` : key} (${bytes} bytes)`);
  return ` It is ${summary(result)}, largest: ${largest.join(", ")}.`;
}

/**
 * `result` as JSON with its largest parts replaced by their size and path until it fits in `maxBytes`,
 * or undefined if leaving parts out isn't enough. `pathOf` gives the path of one of its keys or indexes.
 */
function omitLargestParts(
  result: object,
  pathOf: (key: string) => string,
  maxBytes: number,
  pretty: boolean | undefined,
) {
  const shortened = (Array.isArray(result) ? [...result] : { ...result }) as PlainObject;
  // how much room a part takes where it sits: when pretty, each further line is indented once more
  const sizeOfPart = (value: unknown) => {
    const text = jsonText(value, pretty);
    return Buffer.byteLength(text) + 2 * (text.split("\n").length - 1);
  };
  const parts = definedEntries(shortened)
    .map(([key, value]) => ({ key, value, bytes: sizeOfPart(value) }))
    .sort((a, b) => b.bytes - a.bytes);

  let excess = byteLength(result, pretty) - maxBytes;
  for (const { key, value, bytes } of parts) {
    if (excess <= 0) {
      break;
    }
    const kind = isContainer(value) ? summary(value) : typeof value;
    const placeholder = `omitted ${kind}, ${byteLength(value)} bytes, at ${pathOf(key)}`;
    const saved = bytes - sizeOfPart(placeholder);
    if (saved > 0) {
      shortened[key] = placeholder;
      excess -= saved;
    }
  }
  return excess <= 0 ? jsonText(shortened, pretty) : undefined;
}

/** Gives the path of each key or index of a result, made from what `jsonpath` matched. */
function partPaths(found: Found[], result: object) {
  return (key: string) =>
    found.length > 1
      ? found[Number(key)].path
      : compactPath(childPath(expandPath(found[0].path), key, Array.isArray(result)));
}

/**
 * The JSON text of everything matching `jsonpath`. Throws if nothing matches. A result over `maxBytes` has
 * its largest parts left out, except search results, where that would lose the matches: those throw.
 */
export async function queryText(idOrFile: string, jsonpath: string, options: QueryOptions): Promise<string> {
  const data = await readDataInput(idOrFile, options);
  const isSearch = options.match !== undefined || options.sortBy !== undefined;
  if (options.limit !== undefined && !isSearch) {
    throw new Error("limit only applies together with match or sortBy");
  }

  let found: Found[] = [];
  let result: unknown;
  if (isSearch) {
    result = searchObjects(data, jsonpath, options);
  } else {
    found = findMatches(data, jsonpath);
    result = found.length === 1 ? found[0].value : found.map((match) => match.value);
    if (options.fields?.length) {
      checkFields([result], options.fields);
      result = pickFields(result, options.fields);
    }
  }

  const { maxBytes, pretty } = options;
  const text = jsonText(result, pretty);
  const bytes = Buffer.byteLength(text);
  if (maxBytes === undefined || bytes <= maxBytes) {
    return text;
  }
  if (!isSearch && isContainer(result)) {
    const shortened = omitLargestParts(result, partPaths(found, result), maxBytes, pretty);
    if (shortened !== undefined) {
      return shortened;
    }
  }
  throw new Error(
    `result is ${bytes} bytes, over the ${maxBytes} byte limit.${describeContents(result)} ` +
      `Narrow the path, keep only some keys with fields${isSearch ? ", lower limit" : ""}, or use outline`,
  );
}

export async function query(idOrFile: string, jsonpath: string, options: QueryOptions) {
  try {
    console.log(await queryText(idOrFile, jsonpath, options));
  } catch (err) {
    fail(err);
  }
}
