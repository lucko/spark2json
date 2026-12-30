#!/usr/bin/env node
import { Command, InvalidArgumentError, Option } from "commander";
import type { HotspotsOptions } from "./commands/hotspots.js";
import type { OutlineOptions } from "./commands/outline.js";
import type { QueryOptions } from "./commands/query.js";
import type { InputOptions } from "./util/input.js";
import { VERSION } from "./util/version.js";

const program = new Command()
  .name("spark2json")
  .description("Convert raw spark profiler data to JSON.")
  .version(VERSION)
  .option("--schema <file|url>", "protobuf schema to use instead of the spark-viewer default");

const list = (value: string) => value.split(",").map((key) => key.trim());

const schema = () => program.opts().schema as string | undefined;

/** An option parser for whole numbers from `min` to `max`. */
const integer =
  (min: number, max = Number.MAX_SAFE_INTEGER) =>
  (value: string) => {
    const number = Number(value);
    if (value.trim() === "" || !Number.isInteger(number) || number < min || number > max) {
      const range = max === Number.MAX_SAFE_INTEGER ? `${min} or more` : `from ${min} to ${max}`;
      throw new InvalidArgumentError(`expected a whole number, ${range}`);
    }
    return number;
  };

const withFile = (command: Command) =>
  command
    .argument("<input>", "spark viewer id, or a .sparkprofile/.sparkheap/.sparkhealth path with --file")
    .option("-f, --file", "treat the input as a local file path instead of a spark viewer id")
    .option("--no-cache", "always download from the server instead of using the local cache");

const withInput = (command: Command) =>
  withFile(command)
    .option("--metadata-only", "only include metadata")
    .option("--no-normalize", "leave the data as spark stores it");

withInput(program.command("convert"))
  .description("convert everything to JSON & output it (can be very large, see query and outline)")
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
  .option("--max-bytes <n>", "leave out the largest parts of a result over this size", integer(1))
  .option("--match <expr>", "keep matched objects where key=value, key^=value (starts with) or key*=value (contains)")
  .option("--sort-by <key>", "sort matched objects by this numeric key, largest first")
  .option("--limit <n>", "with --match or --sort-by, the most results to print (default: 50)", integer(1))
  .option(
    "--fields <keys>",
    "comma-separated keys to keep in each matched object, e.g. className,methodName,time",
    list,
  )
  .addHelpText(
    "after",
    `
Examples:
  spark2json query abcdef '$.metadata.platform' --max-bytes 50000
  spark2json query abcdef '$.threads[*].name'
  spark2json query abcdef '$.threads[0].children[*]' --fields className,methodName,time
  spark2json query abcdef '$..children[*]' --match 'className^=org.example' --sort-by time --fields className,methodName,time`,
  )
  .action(async (input: string, jsonpath: string, options: QueryOptions) => {
    const { query } = await import("./commands/query.js");
    await query(input, jsonpath, { ...options, schema: schema() });
  });

withInput(program.command("outline"))
  .description("print a short, bounded overview of the data (or of one part of it)")
  .argument("[path]", "JSONPath of the part to outline, which must match one value", "$")
  .option("--depth <n>", "levels to show (default: 1, or 30 with --descend)", integer(1))
  .option("--limit <n>", "children to show per level", integer(1), 20)
  .option("--offset <n>", "children to skip, to page through long lists", integer(0), 0)
  .option("--max-string <n>", "longest string to show in full", integer(1), 120)
  .option("--omit <keys>", "comma-separated keys to hide, e.g. lineNumber,methodDesc", list)
  .option(
    "--descend <key>",
    "array key to follow, e.g. children: only its first item is expanded at each level, the others are listed but not expanded. --limit and --offset don't apply",
  )
  .addHelpText(
    "after",
    `
Paths can be passed back to outline or query. Long output is cut off and says so.

Examples:
  spark2json outline abcdef
  spark2json outline abcdef '$.threads' --limit 10
  spark2json outline abcdef '$.threads[0]' --depth 2
  spark2json outline abcdef '$.threads[0]' --depth 20 --descend children --omit lineNumber,parentLineNumber,methodDesc`,
  )
  .action(async (input: string, path: string, options: OutlineOptions) => {
    const { outline } = await import("./commands/outline.js");
    await outline(input, path, { ...options, schema: schema() });
  });

withFile(program.command("hotspots"))
  .description("rank what takes the most time in a sampler profile, or the most memory in a heap summary")
  .option("--thread <name>", "only look at the thread with this name. Default: all threads combined")
  .addOption(
    new Option(
      "--by <metric>",
      "rank by time spent in the frame itself, or including what it calls (default: self)",
    ).choices(["self", "total"]),
  )
  .addOption(
    new Option("--group-by <kind>", "what to group frames by (default: method)").choices([
      "method",
      "class",
      "package",
      "source",
    ]),
  )
  .option("--top <n>", "rows to show (default: 10, at most 50)", integer(1))
  .option("--paths", "also print the path where each group is heaviest")
  .option(
    "--callers <n>",
    "also print the heaviest call chains leading into each group, n callers long (at most 20)",
    integer(1),
  )
  .option("--path <path>", "only the frame at this path and what it calls, e.g. $.threads[0].children[0]{5}")
  .option("--contains <text>", "only groups whose name contains this text (any case), e.g. chunk with --group-by class")
  .addHelpText(
    "after",
    `
Heap summaries take only --group-by package, --contains and --top.
Self time is additive. Total time counts a group once per call path, however deeply it recurses.
With --paths, every "at" path can be passed to outline or query.

Examples:
  spark2json hotspots abcdef
  spark2json hotspots abcdef --group-by source --by total
  spark2json hotspots abcdef --group-by package --top 20
  spark2json hotspots abcdef --group-by class --contains chunk --by total
  spark2json hotspots abcdef --contains sleep --callers 5`,
  )
  .action(async (input: string, options: HotspotsOptions) => {
    const { hotspots } = await import("./commands/hotspots.js");
    await hotspots(input, { ...options, schema: schema() });
  });

program
  .command("serve")
  .description("start the HTTP server")
  .option("-p, --port <port>", "port to listen on", integer(0, 65535), 3000)
  .action(async (options: { port: number }) => {
    const { serve } = await import("./commands/serve.js");
    await serve({ port: options.port, schema: schema() });
  });

program
  .command("mcp")
  .description("start an MCP server (stdio) with outline, query and hotspots tools")
  .option("--allow-files", "let tools read local .sparkprofile/.sparkheap/.sparkhealth files")
  .action(async (options: { allowFiles?: boolean }) => {
    const { mcp } = await import("./commands/mcp.js");
    await mcp({ allowLocalFileRead: options.allowFiles, schema: schema() });
  });

// set after the commands are added, so only a missing or unknown command prints the full usage
program.showHelpAfterError();

await program.parseAsync();
