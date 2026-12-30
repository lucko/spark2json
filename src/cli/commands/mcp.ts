import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { hotspotsText } from "./hotspots.js";
import { outlineText } from "./outline.js";
import { queryText } from "./query.js";
import { errorMessage, type InputOptions } from "../util/input.js";
import { ROOT_PATH } from "../util/tree.js";
import { VERSION } from "../../version.js";

/**
 * Guidance sent to the client when it connects: how to use the tools and what the data means,
 * leaving the analysis to the agent. Claude Code keeps only the first 4,096 characters, so the
 * total must stay below that. skills/spark2json/SKILL.md covers the same ground for the CLI:
 * keep them in step.
 */
const MCP_INSTRUCTIONS = `spark profiler reports (sampler profiles, heap summaries, health reports) decode to JSON far too large to read whole. Pass a spark link or id (abcdef from https://spark.lucko.me/abcdef) as input.

Tools
- spark_outline: a bounded view of one part of the data, to see what a report contains. With descend "children" on a thread or stack frame it follows the heaviest path, listing each sibling under its own path.
- spark_query: exact values by JSONPath. To find stack frames anywhere: $..children[*] with match "methodName=run" (key^=value starts with, key*=value contains), sortBy "time", fields ["className","methodName","time"]; results include their paths.
- spark_hotspots: methods, classes, packages or sources (usually plugins or mods) ranked by self time (in the frame itself) or total time (including callees), for one thread, all threads or one branch (path). contains narrows it to matching names, wherever they are called. callers shows the call chains leading into each row, paths where each is heaviest. On heap summaries it ranks types or packages by size.
- In paths, {n} repeats a step: .children[0]{3} is .children[0] three times. All tools accept it.

The data
- threads[] each hold a tree of stack frames in children, sorted by time, heaviest first. Time is milliseconds, or bytes in allocation profiles.
- Thread time may or may not include idle waiting, so check the call path before reading a frame as work.
- On long profiles spark keeps only recent samples, which can cover less than the time since startTime.
- 0, -1 or an empty value can mean not reported.
- Reports differ by platform and spark version, so check which fields are there with spark_outline. Enums are numbers.

Short and live profiles
A live profile is still running, so the report is a snapshot. spark itself says accuracy improves significantly beyond 30 seconds. If a report does not cover enough, or not the right thing, ask the user for another: /spark profiler start --timeout 300 (stops after 300 seconds and gives a link), adding --only-ticks-over 100 (only slow ticks, where the platform has ticks), --thread * (all threads) or --alloc (memory allocation). /spark heapsummary gives a heap summary.`;

const MAX_OUTLINE_DEPTH = 30;
const MAX_OUTLINE_LIMIT = 100;
const MAX_QUERY_LIMIT = 200;
const MAX_QUERY_BYTES = 100_000;
const MAX_STRING_LENGTH = 10_000;
const MAX_HOTSPOTS_ROWS = 50;
const MAX_HOTSPOTS_CALLERS = 20;

const DEFAULT_OUTLINE = { depth: 1, limit: 20, offset: 0, maxString: 120 };
const DEFAULT_QUERY_BYTES = 50_000;

const READ_ONLY_TOOL = { readOnlyHint: true, openWorldHint: true };
const LOCAL_FILE_PATTERN = /\.spark(profile|heap|health)$/i;

export interface McpOptions {
  schema?: string;
  allowLocalFileRead?: boolean;
}

/** What every tool takes to find its data. */
interface DataSource {
  inputSchema: z.ZodString;
  inputOptions: (idOrFile: string, metadataOnly?: boolean) => InputOptions;
}

const metadataOnlySchema = z.boolean().optional().describe("only load the report's metadata, which is much faster");

function createDataSource({ schema, allowLocalFileRead }: McpOptions): DataSource {
  const idDescription = "spark link or id, e.g. https://spark.lucko.me/abcdef or abcdef";
  const fileDescription = "a path to a .sparkprofile, .sparkheap or .sparkhealth file";

  return {
    inputSchema: z.string().describe(allowLocalFileRead ? `${idDescription}, or ${fileDescription}` : idDescription),
    inputOptions: (idOrFile, metadataOnly) => ({
      file: allowLocalFileRead && LOCAL_FILE_PATTERN.test(idOrFile),
      metadataOnly,
      schema,
      keepInMemory: true,
      mcp: true,
    }),
  };
}

async function toToolResult(work: () => Promise<string>) {
  try {
    return { content: [{ type: "text" as const, text: await work() }] };
  } catch (err) {
    return { isError: true, content: [{ type: "text" as const, text: errorMessage(err) }] };
  }
}

function registerOutlineTool(server: McpServer, { inputSchema, inputOptions }: DataSource) {
  server.registerTool(
    "spark_outline",
    {
      description:
        "What is inside this part of a spark report? A short, bounded view of the raw data. " +
        "In paths, {n} repeats a step: .children[0]{3} is .children[0] three times. " +
        "Also the way to follow the heaviest call path of a thread: path $.threads[N] (list them with spark_query on $.threads, fields name and time), descend children, depth 20, " +
        "omit lineNumber/parentLineNumber/methodDesc/times (frames are sorted by time, so the first child is the heaviest). " +
        "With descend each sibling is listed under its own path, ready to pass back. Long output is cut off and says so.",
      inputSchema: z.strictObject({
        input: inputSchema,
        path: z
          .string()
          .optional()
          .describe(`JSONPath of the part to outline, matching exactly one value. Default: ${ROOT_PATH}`),
        depth: z
          .number()
          .int()
          .min(1)
          .max(MAX_OUTLINE_DEPTH)
          .optional()
          .describe(`levels to show. Default ${DEFAULT_OUTLINE.depth}, or 30 with descend`),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_OUTLINE_LIMIT)
          .optional()
          .describe(`children to show per level. Default ${DEFAULT_OUTLINE.limit}`),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(`children to skip, to page through long lists. Default ${DEFAULT_OUTLINE.offset}`),
        maxString: z
          .number()
          .int()
          .min(1)
          .max(MAX_STRING_LENGTH)
          .optional()
          .describe(`longest string to show in full. Default ${DEFAULT_OUTLINE.maxString}`),
        omit: z
          .array(z.string())
          .optional()
          .describe("keys to hide at every level, e.g. lineNumber. Hidden keys don't count towards limit"),
        descend: z
          .string()
          .optional()
          .describe(
            "array key to follow (e.g. children): at each level only its first item is expanded, " +
              "the others are listed (up to 5, with their keys) but not expanded. limit and offset don't apply",
          ),
        metadataOnly: metadataOnlySchema,
      }),
      annotations: READ_ONLY_TOOL,
    },
    (args) =>
      toToolResult(() =>
        outlineText(args.input, args.path ?? ROOT_PATH, {
          ...inputOptions(args.input, args.metadataOnly),
          depth: args.depth,
          limit: args.limit ?? DEFAULT_OUTLINE.limit,
          offset: args.offset ?? DEFAULT_OUTLINE.offset,
          maxString: args.maxString ?? DEFAULT_OUTLINE.maxString,
          omit: args.omit,
          descend: args.descend,
        }),
      ),
  );
}

function registerQueryTool(server: McpServer, { inputSchema, inputOptions }: DataSource) {
  server.registerTool(
    "spark_query",
    {
      description:
        "What are the exact values at this JSONPath in a spark report, e.g. $.metadata.platformStatistics (fields tps,mspt) or $.threads[*].name? " +
        "One match is returned as-is, several as an array. " +
        "To find stack frames by name, use match and sortBy, e.g. jsonpath $..children[*], match methodName=run, sortBy time: each result has its path, and nested objects or lists only if named in fields. " +
        "Filter expressions and multi-key brackets are not supported. " +
        "Over the byte limit, the largest parts are replaced by their size and path; a match or sortBy result that is too big fails instead.",
      inputSchema: z.strictObject({
        input: inputSchema,
        jsonpath: z.string().describe("JSONPath expression"),
        fields: z
          .array(z.string())
          .optional()
          .describe("keep only these keys of each matched object, e.g. [className, methodName, time]"),
        match: z
          .string()
          .optional()
          .describe(
            "keep only matched objects where key=value, key^=value (starts with) or key*=value (contains), e.g. className^=org.example. " +
              "Returns {total, shown, results} where each result has its path, which you can pass back to spark_outline or spark_query",
          ),
        sortBy: z
          .string()
          .optional()
          .describe("sort matched objects by this numeric key, largest first (e.g. time). Same result shape as match"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_QUERY_LIMIT)
          .optional()
          .describe("with match or sortBy, the most results to return. Default 50"),
        maxBytes: z
          .number()
          .int()
          .min(1)
          .max(MAX_QUERY_BYTES)
          .optional()
          .describe(`size limit. Default ${DEFAULT_QUERY_BYTES}`),
        metadataOnly: metadataOnlySchema,
      }),
      annotations: READ_ONLY_TOOL,
    },
    (args) =>
      toToolResult(() =>
        queryText(args.input, args.jsonpath, {
          ...inputOptions(args.input, args.metadataOnly),
          fields: args.fields,
          match: args.match,
          sortBy: args.sortBy,
          limit: args.limit,
          maxBytes: args.maxBytes ?? DEFAULT_QUERY_BYTES,
        }),
      ),
  );
}

function registerHotspotsTool(server: McpServer, { inputSchema, inputOptions }: DataSource) {
  server.registerTool(
    "spark_hotspots",
    {
      description:
        "Where does the time or memory go? For sampler profiles, ranks the methods, classes, packages or sources (usually plugins or mods) " +
        "with the most self time (in the frame itself) or total time (including callees). For heap summaries, ranks types, " +
        "or packages with groupBy package, with contains giving a combined total. " +
        "Use groupBy source with by total to attribute time to plugins or mods; use contains to total one class or method wherever it is called. " +
        "Set callers to see what leads into each row, paths to get where each is heaviest, or path to rank within one branch. " +
        "Heap summaries take only groupBy package, contains and top.",
      inputSchema: z.strictObject({
        input: inputSchema,
        thread: z.string().optional().describe("only look at the thread with this name. Default: all threads combined"),
        by: z.enum(["self", "total"]).optional().describe("rank by self or total time. Default self"),
        groupBy: z
          .enum(["method", "class", "package", "source"])
          .optional()
          .describe(
            "what to group frames by. source is the owner of the code, usually a plugin or mod. Default method. " +
              "Heap summaries take only package",
          ),
        top: z.number().int().min(1).max(MAX_HOTSPOTS_ROWS).optional().describe("rows to return. Default 10"),
        paths: z.boolean().optional().describe("also give the path where each group is heaviest"),
        callers: z
          .number()
          .int()
          .min(1)
          .max(MAX_HOTSPOTS_CALLERS)
          .optional()
          .describe("also give the heaviest call chains leading into each row, this many callers long, e.g. 6"),
        path: z
          .string()
          .optional()
          .describe(
            "only the frame at this path and what it calls, e.g. $.threads[0].children[0]{5}; percentages are of it. Not with thread",
          ),
        contains: z
          .string()
          .optional()
          .describe("only groups whose name contains this text (any case), e.g. chunk with groupBy class and by total"),
      }),
      annotations: READ_ONLY_TOOL,
    },
    (args) =>
      toToolResult(() =>
        hotspotsText(args.input, {
          ...inputOptions(args.input),
          thread: args.thread,
          by: args.by,
          groupBy: args.groupBy,
          top: args.top,
          paths: args.paths,
          callers: args.callers,
          path: args.path,
          contains: args.contains,
        }),
      ),
  );
}

function createServer(options: McpOptions) {
  const server = new McpServer({ name: "spark2json", version: VERSION }, { instructions: MCP_INSTRUCTIONS });
  const dataSource = createDataSource(options);

  registerOutlineTool(server, dataSource);
  registerQueryTool(server, dataSource);
  registerHotspotsTool(server, dataSource);
  return server;
}

export function mcp(options: McpOptions) {
  serveStdio(() => createServer(options));
  // stdout carries the protocol, so anything else must go to stderr
  console.error("spark2json mcp server running on stdio");
}
