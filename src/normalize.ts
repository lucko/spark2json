import type { SparkData } from "./spark.js";

interface Node {
  time: number;
  times: number[];
  children: Node[];
  childrenRefs?: number[];
}

/**
 * Turns sampler data into the nested tree it represents, in place.
 *
 * Newer spark versions store every stack trace node of a thread in one flat array
 * (`thread.children`) and link them with `childrenRefs` indexes. This replaces each
 * `children` array with the real child nodes and removes `childrenRefs`. It then sets
 * `time` to the sum of `times` where per-window times exist, and sorts every `children`
 * array by `time`, longest first.
 *
 * Does nothing for data that isn't sampler data. Threads in the older, already nested
 * format are not unflattened.
 */
export function normalizeSampler(data: SparkData): SparkData {
  if (data.type !== "sampler" || !Array.isArray(data.threads)) {
    return data;
  }

  const threads = data.threads as Node[];

  // unflatten each thread's children based on childrenRefs.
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

  // calculate total time for each node
  const nodes: Node[] = [];
  const pending = [...threads];
  for (let node = pending.pop(); node; node = pending.pop()) {
    nodes.push(node);
    if (node.times.length) {
      let total = 0;
      for (const time of node.times) {
        total += time;
      }
      node.time = total;
    }
    for (const child of node.children) {
      pending.push(child);
    }
  }

  // sort children of each node by total time, longest first
  for (const node of nodes) {
    node.children.sort((a, b) => b.time - a.time);
  }

  return data;
}

interface MetricSeries {
  startTimestampMs?: number;
  timestampDeltasMs?: number[];
  timestampsMs?: number[];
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

/**
 * Tidies up metadata, in place, for any type of spark data.
 *
 * - Parses the JSON-encoded values of `metadata.serverConfigurations`. Values that
 *   aren't valid JSON are left as strings.
 * - Turns the delta-encoded times of each `metadata.metrics` series into `timestampsMs`,
 *   one epoch time per value.
 */
export function normalizeMetadata(data: SparkData): SparkData {
  decodeMetricTimestamps(data);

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
        // not JSON; keep the raw string
      }
    }
  }
  return data;
}
