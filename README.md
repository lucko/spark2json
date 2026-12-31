# spark2json [![npm](https://img.shields.io/npm/v/@lucko/spark2json)](https://www.npmjs.com/package/@lucko/spark2json)

A command-line tool, library and MCP server for converting [spark](https://spark.lucko.me) profiler, heap and health data into JSON.

spark's [raw data](https://spark.lucko.me/docs/misc/Raw-spark-data) is a compact binary (protobuf) format, so you need to decode it before it can be read. This tool does that! Point it at a spark URL or a file on disk and you can print the JSON, browse it in your terminal, serve it over HTTP, or use it from your own code :)

<p align="center">
  <img src=".github/screenshot.png" alt="Browsing a spark profile with the view command" width="500">
</p>

## Contents

- [Getting started](#getting-started)
- [Command line](#command-line)
  - [Convert to JSON](#convert-to-json)
  - [Explore interactively](#explore-interactively)
  - [Search and summarise](#search-and-summarise)
- [AI agents](#ai-agents)
  - [MCP server](#mcp-server)
  - [Skill file](#skill-file)
- [HTTP server](#http-server)
  - [Docker](#docker)
- [Library](#library)
- [Reference](#reference)
  - [Normalization](#normalization)
  - [Cache](#cache)
  - [Environment variables](#environment-variables)
  - [Schema](#schema)
- [Development](#development)

## Getting started

You need Node 22.12 or newer. There's nothing to install, just run it with `npx`:

```
npx @lucko/spark2json convert <id>
```

where `<id>` is the last part of a spark URL, so for `https://spark.lucko.me/abcdef` it's `abcdef` (the full link works too). You can also point it at a file you downloaded (`.sparkprofile`, `.sparkheap` or `.sparkhealth`) by adding `--file`:

```
npx @lucko/spark2json convert --file ./abcdef.sparkprofile
```

If you'd rather not use `npx` every time, `npm install -g @lucko/spark2json` gives you a `spark2json` command.

## Command line

### Convert to JSON

`convert` prints the whole report as JSON. It goes to stdout, so it pipes nicely into tools like `jq`.

| Option            | What it does                                                                   |
| ----------------- | ------------------------------------------------------------------------------ |
| `-f, --file`      | Treat the input as a file path instead of a spark id                           |
| `--metadata-only` | Leave out the bulk of the data (thread samples, heap entries, etc.)            |
| `--no-normalize`  | Leave the data exactly as spark stores it, see [Normalization](#normalization) |
| `--no-cache`      | Always download from the server, see [Cache](#cache)                           |
| `--pretty`        | Indent the output so it's readable                                             |
| `--schema <src>`  | Use a different protobuf schema (file or URL), see [Schema](#schema)           |

```
npx @lucko/spark2json convert abcdef --metadata-only --pretty
npx @lucko/spark2json convert abcdef | jq '.metadata.platform'
```

Profiles can get big. A long sampler profile can easily be over 100MB of JSON, which is a lot to scroll through or process.

### Explore interactively

```
npx @lucko/spark2json view <id>
npx @lucko/spark2json view --file ./abcdef.sparkprofile
```

`view` opens the data as a tree where everything starts collapsed, so you can open up just the parts you care about.

| Key                  | Action                                                    |
| -------------------- | --------------------------------------------------------- |
| `↑` `↓` (or `k` `j`) | Move up and down                                          |
| `→` (or `l`)         | Expand the selected node                                  |
| `←` (or `h`)         | Collapse it, or jump to its parent if it's already closed |
| `enter` / `space`    | Toggle the selected node                                  |
| `PgUp` `PgDn`        | Move a page at a time                                     |
| `g` / `G`            | Jump to the top / bottom                                  |
| `q` or `esc`         | Quit                                                      |

The path to the selected value is shown at the top, which is handy if you want to use it with `query` or the server's `path` parameter afterwards. `view` needs an interactive terminal, and it also accepts `--metadata-only` if the full data is too heavy to load.

### Search and summarise

These commands are for finding things in a report without reading all of it. They have been tailored for the needs of AI agents rather than humans. Humans should use the spark web viewer! :P

- `outline` gives a short, bounded overview of the data. `--descend children` follows the heaviest call path in one go, and `--omit` hides noisy keys.
- `query` fetches exactly what you need with a JSONPath expression. `--fields` keeps only some keys, and `--match` finds objects by a key's value, for example every frame in one package.
- `hotspots` ranks the methods, classes, packages or sources (usually plugins or mods) that take the most time, by self time or total time. `--group-by source` gives totals per source, `--contains` narrows it to groups whose name contains some text (any case), `--callers` shows the call chains leading into each group, and `--path` ranks within one branch. On heap summaries it ranks types or packages by size.

## AI agents

An agent can use the MCP server, or the command line with the skill file. Either way, have it run this tool locally rather than fetching from the official site, which saves load on shared infrastructure.

### MCP server

`spark2json mcp` starts an [MCP](https://modelcontextprotocol.io) server on stdio with three tools, `spark_outline`, `spark_query` and `spark_hotspots`, which work like the [search commands](#search-and-summarise). Add it to your client:

```bash
# Claude Code
claude mcp add spark2json -- npx -y @lucko/spark2json mcp

# Codex
codex mcp add spark2json -- npx -y @lucko/spark2json mcp

# Gemini
gemini mcp add spark2json npx -y @lucko/spark2json mcp
```

If your client isn't listed, give it the command `npx -y @lucko/spark2json mcp`.

Tools only accept spark ids unless you add `--allow-files`, which lets them read local `.sparkprofile`, `.sparkheap` and `.sparkhealth` files.

### Skill file

If you'd rather not run an MCP server, the [skill file](skills/spark2json/SKILL.md) teaches an agent the same workflow using the CLI. It ships in the npm package.

## HTTP server

```
npx @lucko/spark2json serve
npx @lucko/spark2json serve --port 8080
```

This starts a small HTTP server on port 3000 (or whatever you pass to `--port`) that fetches and decodes spark data on request:

```
GET http://localhost:3000/<id>
GET http://localhost:3000/<id>?full=1
GET http://localhost:3000/<id>?full=1&normalize=0
GET http://localhost:3000/<id>?path=$.metadata.platform
```

Without `full=1` you only get the metadata. Sampler data is [normalized](#normalization) unless you pass `normalize=0`. Unlike the CLI, the server leaves encoded values in the metadata as spark stores them. The `path` parameter takes a [JSONPath](https://github.com/JSONPath-Plus/JSONPath) expression if you only want part of the result.

### Docker

An image is published to GitHub Container Registry. By default it runs the server:

```
docker run -p 3000:3000 ghcr.io/lucko/spark2json
```

Anything you put after the image name is passed to the CLI instead:

```
docker run --rm ghcr.io/lucko/spark2json convert <id> --pretty
docker run --rm -v "$PWD:/data" ghcr.io/lucko/spark2json convert --file /data/abcdef.sparkprofile
```

Add `-it` if you want to use `view`.

## Library

It's quite simple!

```ts
import { fetchSpark } from "@lucko/spark2json";

const data = await fetchSpark("abcdef");
console.log(data.type); // "sampler", "heap" or "health"
```

That's all you need for something that just wants to access the data: give it the id from a spark URL and you get the JSON back. A few things you can tweak:

```ts
const data = await fetchSpark("abcdef", {
  metadataOnly: true, // skip the bulky parts
  normalize: false, // keep the data exactly as spark stores it
  signal: AbortSignal.timeout(5000), // give up after 5 seconds
  headers: { "User-Agent": "my-bot" },
});
```

If you turn normalizing off, you can still apply it later with `normalizeSampler(data)` and `normalizeMetadata(data)`, which change the data in place.

If the report can't be fetched or decoded, a `SparkError` is thrown. HTTP failures carry the status code in `error.status`. Network errors, timeouts and schema loading errors are thrown as they are.

```ts
import { fetchSpark, SparkError } from "@lucko/spark2json";

try {
  await fetchSpark("nope");
} catch (err) {
  if (err instanceof SparkError && err.status === 404) {
    console.log("that report doesn't exist");
  }
}
```

The data you get back follows spark's protobuf schema. It isn't typed here, it can change whenever spark changes, and it isn't part of this package's API, so don't rely on specific fields staying the same between spark versions.

## Reference

### Normalization

By default, spark2json tidies the data up so it's easier to work with: stack traces are nested instead of stored as a flat list, children are sorted by time, and encoded values are unpacked into real JSON. If you'd rather have the data exactly as spark stores it, use `--no-normalize`.

### Cache

The CLI and MCP server keep downloaded reports on disk, so running several commands on the same report only downloads it once. The HTTP server and library don't use this cache.

| Platform | Location                          |
| -------- | --------------------------------- |
| macOS    | `~/Library/Caches/spark2json`     |
| Windows  | `%LOCALAPPDATA%\spark2json\Cache` |
| Other    | `~/.cache/spark2json`             |

Nothing is ever removed, so delete the folder if it grows too big. To skip the cache for a command, pass `--no-cache`.

The MCP server also keeps the last report it read in memory, until it reads another or a minute passes without use.

### Environment variables

| Variable               | Used by                      | What it does                                              |
| ---------------------- | ---------------------------- | --------------------------------------------------------- |
| `SPARK2JSON_CACHE_DIR` | CLI, MCP server              | Changes where the [cache](#cache) is kept                 |
| `BYTEBIN_URL`          | CLI, MCP server, HTTP server | Downloads reports from this URL instead of the default    |
| `BYTEBIN_API_KEY`      | HTTP server                  | Sent with each download, along with the caller's address  |

### Schema

The schema used to decode the data is fetched from the [spark-viewer repo](https://github.com/lucko/spark-viewer/blob/master/proto/spark.proto) the first time it's needed, so internet access is required, but you always get the latest version. If you want to use a local copy or a different URL, pass `--schema <file or url>` to the CLI, or use `loadSchema(source)` and hand the result to the library functions through the `schema` option.

## Development

```
yarn install
yarn dev <args...>  # build, then run the CLI with the given arguments
yarn build          # compile with tsc
yarn format         # run prettier
```

## License

MIT
