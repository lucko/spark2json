---
name: spark2json
description: Analyse spark profiler reports (sampler profiles, heap summaries, health reports) from a link like https://spark.lucko.me/abcdef or a .sparkprofile/.sparkheap/.sparkhealth file. Use when asked why a server or Java application is slow or lagging, what causes lag spikes, which plugin, mod or method is responsible, how memory is used, or to summarise a spark report.
---

# Reading spark reports with spark2json

spark reports decode to JSON far too large to read whole, so explore them in small steps.

- If you have `spark_outline`, `spark_query` and `spark_hotspots` tools (the spark2json MCP server), use them: their parameters are the camelCase forms of the flags below. Otherwise run the CLI, `npx @lucko/spark2json <command> <id>`. Downloads are cached, so repeated commands are fast.
- `<id>` is a spark link or the end of one (`abcdef` for `https://spark.lucko.me/abcdef`), or a file path with `--file`. The MCP tools only read files if the server was started with `--allow-files`.
- Never run `convert` or `view` on a full report: `convert` prints everything and `view` needs an interactive terminal.
- Don't fetch the `?raw=1` links on the official spark site, which load shared infrastructure.
- Paths the commands print can be passed straight back to `outline`, `query` or `hotspots --path`. In them `{n}` repeats a step: `.children[0]{3}` is `.children[0]` three times. Quote them.

## Exploring a report

Start with `outline <id>` to see what the report contains, then dig in:

- **Where time goes:** `hotspots <id>`, for all threads or one (`--thread <name>`). `--group-by source` shows who owns the code, usually a plugin or mod; `--contains <text>` totals matching names wherever they are called.
- **A call path:** `outline <id> '$.threads[0]' --depth 20 --descend children` follows the heaviest path, listing each sibling under its own path.
- **What leads into something:** `hotspots <id> --contains <text> --callers 6`. `hotspots <id> --path '<path>'` ranks within one branch.
- **Memory:** `hotspots <id> --group-by package` on a heap summary, with `--contains` for a combined total.
- **Frames anywhere:** `query <id> '$..children[*]' --match 'methodName=run' --sort-by time --fields className,methodName,time` returns their paths.

## What the data means

- `threads[]` each hold a tree of stack frames in `children`, sorted by `time`, heaviest first. `time` is milliseconds, or bytes in allocation profiles.
- Thread time may or may not include idle waiting, so check the call path before reading a frame as work.
- On long profiles spark keeps only recent samples, which can cover less than the time since `startTime`.
- `0`, `-1` or an empty value can mean not reported.
- Reports differ by platform and spark version, so check which fields are there with `outline`. Enums are numbers.

## Short and live profiles

A live profile is still running, so the report is a snapshot. spark itself says accuracy improves significantly beyond 30 seconds. If a report does not cover enough, or not the right thing, ask the user for another: `/spark profiler start --timeout 300` (stops after 300 seconds and gives a link), adding `--only-ticks-over 100` (only slow ticks, where the platform has ticks), `--thread *` (all threads) or `--alloc` (memory allocation). `/spark heapsummary` gives a heap summary.

## Commands

`outline <id> [path]` prints a bounded overview of the data, or of the one value at a JSONPath.

- `--depth` (levels, default 1, or 30 with `--descend`), `--limit` (items per level, default 20), `--offset` (to page through long lists, shown in the "… N more" line), `--max-string` (longest string to show in full)
- `--omit a,b` hides noisy keys, which then don't count towards `--limit`
- `--descend <key>` follows only the first item of that array at each level, printing one line per node, with its siblings listed under it; `--limit` and `--offset` don't apply

`query <id> <jsonpath>` prints the matching values: one match as-is, several as an array, exit 1 if the path matches nothing (a `--match` that keeps none of the matches gives `total` 0). Filter expressions (`[?(...)]`) and multi-key brackets are not supported, so use:

- `--fields a,b` to keep only some keys of each matched object
- `--match 'key=value'` to keep objects whose key equals (`=`), starts with (`^=`) or contains (`*=`) the value; `--sort-by <key>` to rank them, largest first; `--limit` to cap them. The output is then `{total, shown, results}` and each result has its `path`, plus nested objects or lists only if named in `--fields`
- `--max-bytes` to cap the output: the largest parts are replaced by their size and path. A `--match` or `--sort-by` result over the cap fails instead

Long `outline` and `hotspots` output is cut off, and says so.

`hotspots <id>` ranks groups of stack frames. Self time is time in the frame itself; `--by total` includes callees, counting each group once per call path so recursion isn't double-counted.

- `--group-by method|class|package|source` (default `method`), `--thread <name>` (default: all threads combined), `--top <n>`, `--contains <text>` (only groups whose name contains the text, any case), `--paths` (also print where each group is heaviest), `--callers <n>` (also print the heaviest call chains leading into each group), `--path <path>` (only that frame and what it calls, not with `--thread`). On heap summaries only `--group-by package`, `--contains` and `--top` apply

Add `--metadata-only` to `outline` or `query` when you only need the metadata, which skips the large data.
