import { fetchSpark, loadSchema, readSparkFile, SparkError, type SparkData } from "../index.js";

export interface InputOptions {
  file?: boolean;
  metadataOnly?: boolean;
  normalize?: boolean;
  schema?: string;
}

export async function readInput(input: string, options: InputOptions): Promise<SparkData> {
  const schema = await loadSchema(options.schema);
  const parseOptions = { metadataOnly: options.metadataOnly, normalize: options.normalize, schema };
  return options.file
    ? readSparkFile(input, parseOptions)
    : fetchSpark(input, { ...parseOptions, baseUrl: process.env.BYTEBIN_URL });
}

export function fail(err: unknown) {
  console.error(err instanceof SparkError ? err.message : err);
  process.exitCode = 1;
}
