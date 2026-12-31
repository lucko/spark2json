import type { SparkData } from "./spark.js";

interface Node {
  time: number;
  times: number[];
  children: Node[];
  childrenRefs?: number[];
}

interface MetricSeries {
  startTimestampMs?: number;
  timestampDeltasMs?: number[];
  timestampsMs?: number[];
}

/**
 * Performs in-place normalization of spark sampler data.
 * 
 * - unflatten children references
 * - calculate total times for each node
 * - sort children by time
 */
export function normalizeSampler(data: SparkData): SparkData {
  if (data.type !== "sampler" || !Array.isArray(data.threads)) {
    return data;
  }

  const threads = data.threads as Node[];
  unflattenChildrenRefs(threads);
  const nodes = getAllNodes(threads);
  calculateTotalTime(nodes);
  sortChildrenByTime(nodes);
  return data;
}

/**
 * Performs in-place normalization of spark sampler/heap/health metadata.
 * 
 * - decode metric timestamps (replace delta with absolute timestamp)
 * - decode server configurations (parse JSON-encoded values)
 */
export function normalizeMetadata(data: SparkData): SparkData {
  decodeMetricTimestamps(data);
  decodeServerConfigurations(data);
  return data;
}

function unflattenChildrenRefs(threads: Node[]) {
  for (const thread of threads) {
    if (!thread.childrenRefs?.length) {
      continue;
    }
    const flat = thread.children;
    const link = (node: Node) => {
      node.children = (node.childrenRefs ?? []).map((ref) => flat[ref]);
      delete node.childrenRefs;
    };
    link(thread);
    for (const node of flat) {
      link(node);
    }
  }
}

function getAllNodes(threads: Node[]): Node[] {
  const nodes: Node[] = [];
  const pending = [...threads];
  for (let node = pending.pop(); node; node = pending.pop()) {
    nodes.push(node);
    for (const child of node.children) {
      pending.push(child);
    }
  }
  return nodes;
}

function calculateTotalTime(nodes: Node[]) {
  for (const node of nodes) {
    if (node.times.length) {
      let total = 0;
      for (const time of node.times) {
        total += time;
      }
      node.time = total;
    }
  }
}

function sortChildrenByTime(nodes: Node[]) {
  for (const node of nodes) {
    node.children.sort((a, b) => b.time - a.time);
  }
}

function decodeMetricTimestamps(data: SparkData) {
  const metrics = (data.metadata as { metrics?: Record<string, MetricSeries | null> } | undefined)?.metrics;
  for (const series of Object.values(metrics ?? {})) {
    if (!series?.timestampDeltasMs) {
      continue;
    }
    let time = series.startTimestampMs ?? 0;
    series.timestampsMs = series.timestampDeltasMs.map((delta) => (time += delta));
    delete series.startTimestampMs;
    delete series.timestampDeltasMs;
  }
}

function decodeServerConfigurations(data: SparkData) {
  const configs = (data.metadata as { serverConfigurations?: Record<string, unknown> } | undefined)
    ?.serverConfigurations;
  if (configs && typeof configs === "object") {
    for (const [name, value] of Object.entries(configs)) {
      if (typeof value !== "string") {
        continue;
      }
      try {
        configs[name] = JSON.parse(value);
      } catch {
        // keep the raw string
      }
    }
  }
}
