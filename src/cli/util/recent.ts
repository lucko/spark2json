import type { SparkData } from "../../index.js";

const IDLE_EXPIRY_MS = 60_000;

let recent: { key: string; data: Promise<SparkData> } | undefined;
let expiry: NodeJS.Timeout | undefined;

/**
 * Keeps the last report read in memory, until another is read or it goes unused for a while.
 * Calls share the same object, so none of them may change it. A failed read is not kept.
 */
export function readRecent(key: string, read: () => Promise<SparkData>) {
  if (recent?.key !== key) {
    const data = read();
    recent = { key, data };
    data.catch(() => {
      if (recent?.data === data) {
        recent = undefined;
      }
    });
  }

  clearTimeout(expiry);
  expiry = setTimeout(() => (recent = undefined), IDLE_EXPIRY_MS);
  // an idle server shouldn't be kept running just to free this
  expiry.unref();
  return recent.data;
}
