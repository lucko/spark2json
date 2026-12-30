import fs from "node:fs/promises";
import compile from "pbf/compile.js";
import protoSchema from "protocol-buffers-schema";

export const DEFAULT_SCHEMA_URL =
  "https://raw.githubusercontent.com/lucko/spark-viewer/master/proto/spark.proto";

/** A compiled spark protobuf schema, as returned by {@link loadSchema}. */
export type Schema = ReturnType<typeof compile>;

let defaultSchema: Promise<Schema> | undefined;

/**
 * Loads and compiles a spark protobuf schema.
 *
 * @param source URL or file path of a `.proto` file. Defaults to the
 * spark-viewer proto on GitHub. The default schema is loaded once per process.
 */
export function loadSchema(source?: string): Promise<Schema> {
  if (source !== undefined) {
    return load(source);
  }
  defaultSchema ??= load(DEFAULT_SCHEMA_URL).catch((err) => {
    defaultSchema = undefined;
    throw err;
  });
  return defaultSchema;
}

async function load(source: string): Promise<Schema> {
  let proto: string;
  if (/^https?:\/\//.test(source)) {
    const res = await fetch(source);
    if (!res.ok) {
      throw new Error(`failed to load schema: ${res.status} - ${res.statusText}`);
    }
    proto = await res.text();
  } else {
    proto = await fs.readFile(source, "utf8");
  }
  return compile(protoSchema.parse(proto));
}
