import fs from "node:fs/promises";
import { STATUS_CODES } from "node:http";
import path from "node:path";
import { PbfReader } from "pbf";
import { normalizeMetadata, normalizeSampler } from "./normalize.js";
import { loadSchema, type Schema } from "./schema.js";
import { userAgent } from "./version.js";

/**
 * Decoded spark data.
 *
 * The contents are defined by the spark protobuf schema, are subject to change
 * at any time, and are not part of this package's API surface.
 */
export type SparkData = {
  type: "sampler" | "heap" | "health";
  [key: string]: unknown;
};

/** Thrown when spark data cannot be fetched, read or parsed. */
export class SparkError extends Error {
  /** HTTP status, when the failure came from the content service response. */
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "SparkError";
    this.status = status;
  }
}

export interface ParseOptions {
  /** Only decode metadata, skipping the bulk of the data. Default: `false`. */
  metadataOnly?: boolean;
  /** Schema to decode with. Default: the schema from {@link loadSchema}. */
  schema?: Schema;
  /**
   * Normalize the decoded data into a friendlier shape. Set to `false` to get the data
   * exactly as decoded, which also disables `normalizeMetadata`. Default: `true`.
   *
   * For sampler data this unflattens stack traces into a nested tree, sums `times` into
   * `time`, and sorts `children` by time (see {@link normalizeSampler}). It also applies
   * metadata normalization, unless `normalizeMetadata` is `false`.
   */
  normalize?: boolean;
  /**
   * Set to `false` to skip metadata normalization while keeping the rest of `normalize`,
   * e.g. to leave the JSON-encoded values of `metadata.serverConfigurations` as strings
   * (see {@link normalizeMetadata}). Has no effect when `normalize` is `false`.
   * Default: `true`.
   */
  normalizeMetadata?: boolean;
}

export interface FetchOptions extends ParseOptions {
  /** Base URL of the content service instance. Default: `https://spark-usercontent.lucko.me/`. */
  baseUrl?: string;
  /** Extra request headers, merged over the default `User-Agent: spark2json/<version>`. */
  headers?: Record<string, string>;
  /** Custom `fetch` implementation. Default: the global `fetch`. */
  fetch?: typeof fetch;
  /** Signal to abort the request, e.g. `AbortSignal.timeout(5000)`. */
  signal?: AbortSignal;
}

const CONTENT_TYPES = {
  sampler: "application/x-spark-sampler",
  heap: "application/x-spark-heap",
  health: "application/x-spark-health",
};

const FILE_EXTENSIONS: Record<string, string> = {
  ".sparkprofile": CONTENT_TYPES.sampler,
  ".sparkheap": CONTENT_TYPES.heap,
  ".sparkhealth": CONTENT_TYPES.health,
};

/**
 * Fetches spark data from the content service and decodes it.
 *
 * @param id the spark viewer id, e.g. `abcdef` from `https://spark.lucko.me/abcdef`
 * @throws {SparkError} if the request fails or the data cannot be decoded
 * @example
 * const data = await fetchSpark("abcdef", { metadataOnly: true });
 */
export async function fetchSpark(id: string, options: FetchOptions = {}): Promise<SparkData> {
  const doFetch = options.fetch ?? fetch;
  const res = await doFetch((options.baseUrl ?? "https://spark-usercontent.lucko.me/").replace(/\/?$/, "/") + id, {
    headers: { "User-Agent": userAgent(), ...options.headers },
    signal: options.signal,
  });
  if (!res.ok) {
    const statusText = res.statusText || STATUS_CODES[res.status] || "";
    throw new SparkError(`err: ${res.status} - ${statusText}`, res.status);
  }

  const contentType = res.headers.get("content-type") ?? "";
  const buffer = await res.arrayBuffer();
  try {
    return await parseSpark(buffer, { ...options, contentType });
  } catch (err) {
    if (err instanceof SparkError) {
      throw err;
    }
    throw new SparkError(`parse error: ${(err as Error).message}`);
  }
}

/**
 * Decodes spark data you already have.
 *
 * @param buffer the raw protobuf bytes
 * @param options.contentType the content type, e.g. `application/x-spark-sampler`
 * @throws {SparkError} if the content type is not a known spark type
 */
export async function parseSpark(
  buffer: ArrayBuffer | Uint8Array,
  options: ParseOptions & { contentType: string },
): Promise<SparkData> {
  const schema = options.schema ?? (await loadSchema());
  const full = !options.metadataOnly;
  const pbf = new PbfReader(buffer);

  let data: SparkData;
  switch (options.contentType) {
    case CONTENT_TYPES.sampler:
      data = {
        type: "sampler",
        ...(full ? schema.readSamplerData : schema.readSamplerDataLite)(pbf),
      };
      break;
    case CONTENT_TYPES.heap:
      data = {
        type: "heap",
        ...(full ? schema.readHeapData : schema.readHeapDataLite)(pbf),
      };
      break;
    case CONTENT_TYPES.health:
      data = { type: "health", ...schema.readHealthDataLite(pbf) };
      break;
    default:
      throw new SparkError(`not spark data: the content type is ${options.contentType || "missing"}`);
  }

  if (options.normalize === false) {
    return data;
  }

  normalizeSampler(data);

  if (options.normalizeMetadata !== false) {
    normalizeMetadata(data);
  }

  return data;
}

/**
 * Reads and decodes a local `.sparkprofile`, `.sparkheap` or `.sparkhealth` file.
 *
 * @throws {SparkError} if the file cannot be read or decoded
 */
export async function readSparkFile(file: string, options: ParseOptions = {}): Promise<SparkData> {
  try {
    const contentType = FILE_EXTENSIONS[path.extname(file).toLowerCase()];
    if (!contentType) {
      throw new Error("Unknown file extension. Use .sparkprofile or .sparkheap or .sparkhealth");
    }
    return await parseSpark(await fs.readFile(file), {
      ...options,
      contentType,
    });
  } catch (err) {
    throw new SparkError("Failed to read or parse file: " + (err as Error).message);
  }
}
