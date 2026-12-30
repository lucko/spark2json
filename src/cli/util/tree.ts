import { JSONPath } from "jsonpath-plus";

export const ROOT_PATH = "$";
const PREVIEW_MAX_FIELDS = 3;

/** The JSONPath of a child of `parent`, e.g. `$.threads[1]` or `$['odd key']`. */
export function childPath(parent: string, key: string, parentIsArray: boolean) {
  if (parentIsArray) return `${parent}[${key}]`;
  if (/^[A-Za-z_$][\w$]*$/.test(key)) return `${parent}.${key}`;
  return `${parent}['${key.replace(/[\\']/g, "\\$&")}']`;
}

export const isContainer = (value: unknown): value is object => typeof value === "object" && value !== null;

export const size = (value: object) => (Array.isArray(value) ? value.length : Object.keys(value).length);

export function summary(value: object) {
  const n = size(value).toLocaleString();
  return Array.isArray(value) ? `[${n} ${n === "1" ? "item" : "items"}]` : `{${n} ${n === "1" ? "key" : "keys"}}`;
}

const isIdentifier = (key: string) =>
  key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s_-]+/)
    .some((word) => word === "id" || word === "name");

export function preview(value: object) {
  const fields: string[] = [];
  for (const [k, v] of Object.entries(value)) {
    if (!isIdentifier(k) || isContainer(v) || v === null || v === "") continue;
    fields.push(`${k}=${typeof v === "string" ? JSON.stringify(v) : v}`);
    if (fields.length === PREVIEW_MAX_FIELDS) break;
  }
  return fields.join(" ");
}

/** Every value matching the JSONPath expression, as an array (empty if nothing matches). */
export function select(data: object, path: string): unknown[] {
  return JSONPath({ path, json: data, wrap: true, preventEval: true }) as unknown[];
}
