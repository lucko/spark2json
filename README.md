# spark2json [![npm](https://img.shields.io/npm/v/@lucko/spark2json)](https://www.npmjs.com/package/@lucko/spark2json)

A tool and library for converting [spark](https://spark.lucko.me) profiler, heap and health data into JSON.

spark's [raw data](https://spark.lucko.me/docs/misc/Raw-spark-data) is a compact binary (protobuf) format, so you need to decode it before it can be read. This tool does that! Point it at a spark URL or a file on disk and you can print the JSON, browse it in your terminal, serve it over HTTP, or use it from your own code :)

<p align="center">
  <img src=".github/screenshot.png" alt="Browsing a spark profile with the view command" width="500">
</p>

## Getting started

You need Node 20 or newer. There's nothing to install, just run it with `npx`:

```
npx @lucko/spark2json <id>
```

where `<id>` is the last part of a spark URL, so for `https://spark.lucko.me/abcdef` it's `abcdef`. You can also point it at a file you downloaded (`.sparkprofile`, `.sparkheap` or `.sparkhealth`) by adding `--file`:

```
npx @lucko/spark2json --file ./abcdef.sparkprofile
```

If you'd rather not use `npx` every time, `npm install -g @lucko/spark2json` gives you a `spark2json` command.

## Printing JSON

`convert` is the default command, so the examples above are the same as `spark2json convert <id>`. The JSON goes to stdout, so it pipes nicely into tools like `jq`.

| Option            | What it does                                                         |
| ----------------- | -------------------------------------------------------------------- |
| `-f, --file`      | Treat the input as a file path instead of a spark id                 |
| `--metadata-only` | Leave out the bulk of the data (thread samples, heap entries, etc.)  |
| `--no-normalize`  | Leave sampler data as spark stores it, see [below](#sampler-data)    |
| `--no-cache`      | Always download from the server, see [Cache](#cache)                    |
| `--pretty`        | Indent the output so it's readable                                   |
| `--schema <src>`  | Use a different protobuf schema (file or URL), see [Schema](#schema) |

```
npx @lucko/spark2json abcdef --metadata-only --pretty
npx @lucko/spark2json abcdef | jq '.metadata.platform'
```

Profiles can get big. A long sampler profile can easily be over 100MB of JSON, which is a lot to scroll through or process.

### Sampler data

To keep sampler profiles safe to encode, spark stores each thread's stack frames as one long flat list, with `childrenRefs` pointing at the index of each frame's children. That's awkward to work with, so by default spark2json tidies it up for you:

- every `children` array holds the actual child frames, and `childrenRefs` is removed
- `time` is filled in as the total of the per-window `times`
- every `children` array is sorted by `time`, longest first

Older profiles are already nested, so only the sorting applies to them. If you'd rather have the data exactly as spark stores it, use `--no-normalize`.

### Cache

Downloads from the content storage service are kept on disk, so running several commands on the same report only downloads it once. They go in `~/Library/Caches/spark2json` on macOS, `%LOCALAPPDATA%\spark2json\Cache` on Windows and `~/.cache/spark2json` elsewhere (set `SPARK2JSON_CACHE_DIR` to change it). The server and library don't use the cache.

## Using with AI agents

The `outline` and `query` CLI commands are meant for tools and agents that will otherwise struggle to read the whole report at once: look around with `outline`, then fetch exactly what you need with `query --max-bytes`. A [skill file](skills/spark2json/SKILL.md) describes this workflow, the shape of the data and some recipes, and ships in the npm package. Agents should run this tool locally rather than fetching `?raw=1` URLs, which return the whole document and can't be queried.

## Exploring in the terminal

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

The path to the selected value is shown at the top, which is handy if you want to use it with `jq` or the server's `path` parameter afterwards. `view` needs an interactive terminal, and it also accepts `--metadata-only` if the full data is too heavy to load.

## Running a server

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

Without `full=1` you only get the metadata. Sampler data is [normalized](#sampler-data) unless you pass `normalize=0`. The `path` parameter takes a [JSONPath](https://github.com/JSONPath-Plus/JSONPath) expression if you only want part of the result.

If you're using the official spark viewer website, you don't need to run anything yourself. Add `?raw=1` to any report URL:

```
GET https://spark.lucko.me/abcdef?raw=1
```

## Docker

An image is published to the GitHub container registry. By default it runs the server:

```
docker run -p 3000:3000 ghcr.io/lucko/spark2json
```

Anything you put after the image name is passed to the CLI instead:

```
docker run --rm ghcr.io/lucko/spark2json <id> --pretty
docker run --rm -v "$PWD:/data" ghcr.io/lucko/spark2json --file /data/abcdef.sparkprofile
```

Add `-it` if you want to use `view`.

## Library usage

It's quite simple!

```ts
import { fetchSpark } from "@lucko/spark2json";

const data = await fetchSpark("abcdef");
console.log(data.type); // "sampler", "heap" or "health"
```

That's all you need for something like a Discord bot: give it the id from a spark URL and you get the JSON back. A few things you can tweak:

```ts
const data = await fetchSpark("abcdef", {
  metadataOnly: true, // skip the bulky parts
  normalize: false, // keep sampler data in spark's flat format
  signal: AbortSignal.timeout(5000), // give up after 5 seconds
  headers: { "User-Agent": "my-bot" },
});
```

If you turn normalizing off, you can still apply it later with `normalizeSampler(data)`, which changes the data in place.

If something goes wrong, a `SparkError` is thrown. HTTP failures carry the status code in `error.status`.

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

## Schema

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
