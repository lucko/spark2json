---
name: spark2json
description: Inspect spark profiler data (sampler profiles, heap summaries, health reports) from a spark URL like https://spark.lucko.me/abcdef or a .sparkprofile/.sparkheap/.sparkhealth file. Use when asked to analyse, debug or summarise a spark report, e.g. to find slow threads or hot methods in a Minecraft server profile.
---

# Reading spark data with spark2json

spark reports decode to JSON that can be very very large, far too much to read. Use `outline` to look around and `query` to pull out specific values. Never run `convert` or `view` on a full report: `convert` prints everything and `view` needs an interactive terminal.

Run the tool locally (`npx @lucko/spark2json ...`). Don't fetch the `?raw=1` URLs on the official spark site: they return the entire document in one go, can't be queried, and put load on shared infrastructure. Locally, downloads are cached on disk, so repeated commands on the same report are fast.

The input is the id at the end of a spark URL (`abcdef` for `https://spark.lucko.me/abcdef`), or a file path with `--file`. The examples below write `<id>`.

## Workflow

1. Look at the top level: `npx @lucko/spark2json outline <id>`
2. Go deeper one step at a time. Every path printed can be passed straight back in: `outline <id> '$.threads' --limit 10`, `outline <id> '$.threads[1]' --depth 2`
3. Fetch exact values with `query` and always set a size limit: `query <id> '$.metadata.platform' --max-bytes 50000`

`outline` options: `--depth` (levels, default 1), `--limit` (items per level, default 20), `--offset` (to page through long lists, printed in the "… N more" line), `--max-string`. `query` takes a JSONPath expression, prints one match as-is and several as an array, and exits 1 on no match. Filter expressions (`[?(...)]`) are disabled, so find an item by listing names and picking its index.

Add `--metadata-only` when you only need the report's metadata (platform, versions, system and memory statistics, config), which skips the large data.

## What the data looks like

For a sampler profile (`type: "sampler"`), roughly:

- `metadata`: who started it, platform and versions, `platformStatistics` and `systemStatistics`, sampler settings, `startTime`/`endTime`
- `threads[]`: one per thread, with `name`, `time` (total) and `children`
- stack nodes: `className`, `methodName`, `lineNumber`, `time` and `children`, nested to call depth; each `children` array is sorted by `time`, longest first
- `timeWindows` and `timeWindowStatistics`: per-window figures

Heap reports have `metadata` and `entries`, and health reports have `metadata` (system statistics and so on) plus time window statistics. The schema is defined by spark, changes over time and isn't a stable API, so confirm field names with `outline` rather than assuming.
