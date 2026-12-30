import { cachedFetch } from "./cache.js";
import { readRecent } from "./recent.js";
import { fetchSpark, loadSchema, readSparkFile, type Schema, type SparkData } from "../../index.js";
import { userAgent } from "../../version.js";

const SPARK_ID = /^[\w-]+$/;
const FETCH_TIMEOUT_MS = 120_000;
const MAX_ERROR_LENGTH = 2000;

const schemas = new Map<string, Promise<Schema>>();

export interface InputOptions {
  file?: boolean;
  metadataOnly?: boolean;
  normalize?: boolean;
  cache?: boolean;
  schema?: string;
  /** Keep the report in memory for the next call, for long-running processes. */
  keepInMemory?: boolean;
  /** Called from the MCP server, rather than the command line. */
  mcp?: boolean;
}

/** The id at the end of a spark viewer link, so links work wherever an id does. Anything else is returned as is. */
export function sparkIdOf(idOrUrl: string) {
  // links get pasted with spaces, <brackets>, a full stop or no scheme
  const pasted = idOrUrl
    .trim()
    .replace(/^<(.*)>$/, "$1")
    .replace(/[./]+$/, "")
    .replace(/^spark\.lucko\.me\//i, "https://spark.lucko.me/");
  if (!/^https?:\/\//i.test(pasted)) {
    return pasted;
  }
  try {
    return new URL(pasted).pathname.split("/").filter(Boolean).pop() ?? pasted;
  } catch {
    return pasted;
  }
}

/** The id to download. Rejects anything else, so that a mistyped file path isn't sent to the server. */
function requireSparkId(idOrUrl: string) {
  const id = sparkIdOf(idOrUrl);
  if (!SPARK_ID.test(id)) {
    throw new Error(
      `not a spark id or link: ${idOrUrl}. To read a local file, use --file, or start the MCP server with --allow-files`,
    );
  }
  return id;
}

/** Like {@link loadSchema}, but a schema given by URL is only downloaded once. */
function loadSchemaOnce(source?: string) {
  if (source === undefined || !/^https?:/.test(source)) {
    return loadSchema(source);
  }
  let schema = schemas.get(source);
  if (!schema) {
    schema = loadSchema(source);
    schema.catch(() => schemas.delete(source));
    schemas.set(source, schema);
  }
  return schema;
}

async function readReport(id: string, options: InputOptions): Promise<SparkData> {
  const schema = await loadSchemaOnce(options.schema);
  const parseOptions = { metadataOnly: options.metadataOnly, normalize: options.normalize, schema };
  return options.file
    ? readSparkFile(id, parseOptions)
    : fetchSpark(id, {
        ...parseOptions,
        baseUrl: process.env.BYTEBIN_URL,
        headers: { "User-Agent": userAgent(options.mcp ? "mcp" : "cli") },
        fetch: options.cache === false ? undefined : cachedFetch(),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
}

export async function readDataInput(idOrFile: string, options: InputOptions): Promise<SparkData> {
  // a file can change on disk, so it is read every time. What a spark id refers to never does
  if (options.file) {
    return readReport(idOrFile, options);
  }
  const id = requireSparkId(idOrFile);
  if (!options.keepInMemory) {
    return readReport(id, options);
  }
  const key = JSON.stringify([id, Boolean(options.metadataOnly)]);
  return readRecent(key, () => readReport(id, options));
}

/** The message of an error, with what caused it, which `fetch` errors keep separately. */
export function errorMessage(err: unknown) {
  if (!(err instanceof Error)) {
    return String(err);
  }
  const cause = err.cause instanceof Error && err.cause.message ? ` (${err.cause.message})` : "";
  const message = err.message + cause;
  // errors quote what was asked for, which can be enormous
  return message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH)}…` : message;
}

export function fail(err: unknown) {
  console.error(errorMessage(err));
  process.exitCode = 1;
}
