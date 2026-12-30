#!/usr/bin/env node
import { Command } from "commander";
import type { OutlineOptions } from "./commands/outline.js";
import type { InputOptions } from "./util/input.js";

const program = new Command()
  .name("spark2json")
  .description("Convert raw spark profiler data to JSON.")
  .option("--schema <file|url>", "protobuf schema to use instead of the spark-viewer default");

const schema = () => program.opts().schema as string | undefined;

const withInput = (command: Command) =>
  command
    .argument("<input>", "spark viewer id, or a .sparkprofile/.sparkheap/.sparkhealth path with --file")
    .option("-f, --file", "treat the input as a local file path instead of a spark viewer id")
    .option("--metadata-only", "only include metadata")
    .option("--no-normalize", "leave sampler data in spark's raw flat format")
    .option("--no-cache", "always download from the server instead of using the local cache");

withInput(program.command("convert", { isDefault: true }))
  .description(
    "convert everything to JSON & output it (can be very large, see query and outline)",
  )
  .option("--pretty", "pretty-print the JSON output")
  .action(async (input: string, options: InputOptions & { pretty?: boolean }) => {
    const { convert } = await import("./commands/convert.js");
    await convert(input, { ...options, schema: schema() });
  });

withInput(program.command("view"))
  .description("explore the data in an interactive collapsible tree (needs a terminal)")
  .action(async (input: string, options: InputOptions) => {
    const { view } = await import("./commands/view.js");
    await view(input, { ...options, schema: schema() });
  });

withInput(program.command("query"))
  .description("print only the parts of the data that match a JSONPath expression")
  .argument("<jsonpath>", "JSONPath expression, e.g. $.threads[0].name")
  .option("--pretty", "pretty-print the JSON output")
  .option("--max-bytes <n>", "fail instead of printing a result larger than this", Number)
  .addHelpText(
    "after",
    `
Examples:
  spark2json query abcdef '$.metadata.platform' --max-bytes 50000
  spark2json query abcdef '$.threads[*].name'`,
  )
  .action(async (input: string, jsonpath: string, options: InputOptions & { pretty?: boolean; maxBytes?: number }) => {
    const { query } = await import("./commands/query.js");
    await query(input, jsonpath, { ...options, schema: schema() });
  });

withInput(program.command("outline"))
  .description("print a short, bounded overview of the data (or of one part of it)")
  .argument("[path]", "JSONPath of the part to outline, which must match one value", "$")
  .option("--depth <n>", "levels to show", Number, 1)
  .option("--limit <n>", "children to show per level", Number, 20)
  .option("--offset <n>", "children to skip, to page through long lists", Number, 0)
  .option("--max-string <n>", "longest string to show in full", Number, 120)
  .addHelpText(
    "after",
    `
Every path printed can be passed back to outline or query.

Examples:
  spark2json outline abcdef
  spark2json outline abcdef '$.threads' --limit 10
  spark2json outline abcdef '$.threads[1]' --depth 2`,
  )
  .action(async (input: string, path: string, options: OutlineOptions) => {
    const { outline } = await import("./commands/outline.js");
    await outline(input, path, { ...options, schema: schema() });
  });

program
  .command("serve")
  .description("start the HTTP server")
  .option("-p, --port <port>", "port to listen on", "3000")
  .action(async (options: { port: string }) => {
    const { serve } = await import("./commands/serve.js");
    await serve({ port: Number(options.port), schema: schema() });
  });

await program.parseAsync();
