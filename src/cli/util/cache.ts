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

/**
 * Wraps `fetch` so successful downloads are kept on disk. A bytebin id never changes, so entries
 * are never invalidated or cleaned up. Cache failures are ignored and fall back to the real fetch.
 */
export function cachedFetch(realFetch: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const key = path.join(cacheDir(), createHash("sha1").update(String(input)).digest("hex"));
    try {
      const [body, type] = await Promise.all([fs.readFile(key), fs.readFile(key + ".type", "utf8")]);
      return new Response(body, { headers: { "content-type": type } });
    } catch {
      // ignore
    }

    const res = await realFetch(input, init);
    if (!res.ok) return res;

    const body = Buffer.from(await res.arrayBuffer());
    const type = res.headers.get("content-type") ?? "";
    try {
      await fs.mkdir(path.dirname(key), { recursive: true });
      const tmp = `${key}.${process.pid}.tmp`;
      await fs.writeFile(tmp, body);
      await fs.writeFile(key + ".type", type);
      await fs.rename(tmp, key);
    } catch {}
    return new Response(body, { headers: { "content-type": type } });
  };
}
