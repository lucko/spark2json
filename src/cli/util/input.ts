import { cachedFetch } from "./cache.js";
import { fetchSpark, loadSchema, readSparkFile, type SparkData } from "../../index.js";

export interface InputOptions {
  file?: boolean;
  metadataOnly?: boolean;
  normalize?: boolean;
  cache?: boolean;
  schema?: string;
}

export async function readInput(input: string, options: InputOptions): Promise<SparkData> {
  const schema = await loadSchema(options.schema);
  const parseOptions = { metadataOnly: options.metadataOnly, normalize: options.normalize, schema };
  return options.file
    ? readSparkFile(input, parseOptions)
    : fetchSpark(input, {
        ...parseOptions,
        baseUrl: process.env.BYTEBIN_URL,
        fetch: options.cache === false ? undefined : cachedFetch(),
      });
}

export function fail(err: unknown) {
  const cause =
    err instanceof Error && err.cause instanceof Error && err.cause.message ? ` (${err.cause.message})` : "";
  console.error(err instanceof Error ? err.message + cause : err);
  process.exitCode = 1;
}
