import { formatBytes, percentOf } from "./format.js";
import { pluralize } from "./tree.js";
import type { SparkData } from "../../index.js";

interface HeapEntry {
  type: string;
  instances: number;
  size: number;
}

interface HeapQuery {
  /** `package` sums the types of each package. Anything else lists types. */
  groupBy?: string;
  contains?: string;
  top: number;
}

interface HeapGroup {
  name: string;
  types: number;
  instances: number;
  size: number;
}

export function packageOf(type: string) {
  // hidden classes end in an address, and lambdas are named after the class that made them
  const className = type
    .replace(/(\[\])+$/, "")
    .replace(/[./]0x[0-9a-f]+$/, "")
    .split("$$")[0];
  const lastDot = className.lastIndexOf(".");
  return lastDot === -1 ? "(no package)" : className.slice(0, lastDot);
}

function totalHeap(entries: { instances: number; size: number }[]) {
  return entries.reduce(
    (total, entry) => ({ instances: total.instances + entry.instances, size: total.size + entry.size }),
    { instances: 0, size: 0 },
  );
}

function groupEntries(entries: HeapEntry[], nameOf: (entry: HeapEntry) => string) {
  const groups = new Map<string, HeapGroup>();
  for (const entry of entries) {
    const name = nameOf(entry);
    const group = groups.get(name) ?? { name, types: 0, instances: 0, size: 0 };
    group.types++;
    group.instances += entry.instances;
    group.size += entry.size;
    groups.set(name, group);
  }
  return [...groups.values()].sort((a, b) => b.size - a.size);
}

/** Ranks the types or packages taking the most memory in a heap summary. */
export function heapHotspotsText(data: SparkData, { groupBy, contains, top }: HeapQuery) {
  if (!Array.isArray(data.entries)) {
    throw new Error("this needs the heap entries, not only the metadata");
  }
  const byPackage = groupBy === "package";
  const all = data.entries as HeapEntry[];
  const groups = groupEntries(all, byPackage ? (entry) => packageOf(entry.type) : (entry) => entry.type);
  const matching =
    contains === undefined
      ? groups
      : groups.filter((group) => group.name.toLowerCase().includes(contains.toLowerCase()));
  const shown = matching.slice(0, top);

  const heap = totalHeap(all);
  const typeCount = new Set(all.map((entry) => entry.type)).size;
  const kind = byPackage ? "package" : "type";
  const lines = [
    `heap summary: ${formatBytes(heap.size)} in ${heap.instances} instances of ${typeCount} types, ` +
      `percentages are of this. Top ${shown.length} of ${matching.length} ${pluralize(matching.length, kind)}`,
  ];
  if (contains !== undefined) {
    const matched = totalHeap(matching);
    lines.push(
      `all matching "${contains}": ${formatBytes(matched.size)} (${percentOf(matched.size, heap.size)}) ` +
        `in ${matched.instances} instances`,
    );
  }
  for (const group of shown) {
    const types = byPackage ? ` (${group.types} ${pluralize(group.types, "type")})` : "";
    lines.push(
      `${formatBytes(group.size).padStart(9)}  ${percentOf(group.size, heap.size).padStart(5)}  ` +
        `${group.instances} instances  ${group.name}${types}`,
    );
  }
  return lines.join("\n");
}
