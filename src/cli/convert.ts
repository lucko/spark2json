import { fetchSpark, loadSchema, readSparkFile, SparkError } from "../index.js";

export async function convert(input: string, options: { file?: boolean; metadataOnly?: boolean; schema?: string }) {
  try {
    const schema = await loadSchema(options.schema);
    const parseOptions = { metadataOnly: options.metadataOnly, schema };
    const data = options.file
      ? await readSparkFile(input, parseOptions)
      : await fetchSpark(input, {
          ...parseOptions,
          baseUrl: process.env.BYTEBIN_URL,
        });
    console.log(JSON.stringify(data));
  } catch (err) {
    console.error(err instanceof SparkError ? err.message : err);
    process.exitCode = 1;
  }
}
