import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function cacheDir() {
  if (process.env.SPARK2JSON_CACHE_DIR) {
    return process.env.SPARK2JSON_CACHE_DIR;
  }

  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Caches", "spark2json");
  } else if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"), "spark2json", "Cache");
  } else {
    return path.join(process.env.XDG_CACHE_HOME ?? path.join(home, ".cache"), "spark2json");
  }
}

const NO_BODY_STATUSES = [101, 103, 204, 205, 304];

interface Download {
  status: number;
  type: string;
  body: Buffer | null;
}

/** Downloads in progress, so that several requests for one report only fetch it once. */
const inProgress = new Map<string, Promise<Download>>();

const isSparkType = (type: string) => type.startsWith("application/x-spark-");

async function readThroughCache(key: string, fetchRemote: () => Promise<Response>): Promise<Download> {
  try {
    const [body, type] = await Promise.all([fs.readFile(key), fs.readFile(key + ".type", "utf8")]);
    if (isSparkType(type)) {
      return { status: 200, type, body };
    }
  } catch {
    // ignore
  }

  const res = await fetchRemote();
  const type = res.headers.get("content-type") ?? "";
  const body = NO_BODY_STATUSES.includes(res.status) ? null : Buffer.from(await res.arrayBuffer());
  if (res.ok && body && isSparkType(type)) {
    try {
      await fs.mkdir(path.dirname(key), { recursive: true });
      const tmp = `${key}.${process.pid}.tmp`;
      await fs.writeFile(tmp, body);
      await fs.writeFile(key + ".type", type);
      await fs.rename(tmp, key);
    } catch {}
  }
  return { status: res.status, type, body };
}

/**
 * Wraps `fetch` so spark data that downloads successfully is kept on disk. A bytebin id never changes,
 * so entries are never invalidated or cleaned up. Cache failures are ignored and fall back to the real fetch.
 */
export function cachedFetch(realFetch: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const key = path.join(cacheDir(), createHash("sha1").update(String(input)).digest("hex"));

    let download = inProgress.get(key);
    if (!download) {
      download = readThroughCache(key, () => realFetch(input, init)).finally(() => inProgress.delete(key));
      inProgress.set(key, download);
    }
    const { status, type, body } = await download;
    return new Response(body && new Uint8Array(body), { status, headers: { "content-type": type } });
  };
}
