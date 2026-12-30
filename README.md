# spark2json

[![npm](https://img.shields.io/npm/v/@lucko/spark2json)](https://www.npmjs.com/package/@lucko/spark2json)

Convert raw spark data to JSON.

See [spark docs](https://spark.lucko.me/docs/misc/Raw-spark-data) for more information about the raw data format.

### usage (web)

If you're using the official spark viewer website, you can just append the `?raw=1` query parameter.

```
GET https://spark.lucko.me/abcdef?raw=1
```

:)

### usage (cli)

```
npx @lucko/spark2json <code>
npx @lucko/spark2json --file <.sparkprofile/.sparkheap/.sparkhealth path>
npx @lucko/spark2json <code> --metadata-only
npx @lucko/spark2json <code> --pretty
```

With Docker:

```
docker run -it --rm ghcr.io/lucko/spark2json <code>
```

### usage (http server)

```
npx @lucko/spark2json serve --port 3000
GET http://localhost:3000/<code>
```

By default, only metadata is returned. Append `?full=1` to the URL to return the full payload.

### usage (library)

```ts
import { fetchSpark } from "@lucko/spark2json";

const data = await fetchSpark("abcdef", { metadataOnly: true });
```

`parseSpark` and `readSparkFile` decode bytes or local files. See the options on each function for `baseUrl`, `headers`, `fetch`, `signal` and `schema`.

The contents of the returned data come from the [spark protobuf schema](https://github.com/lucko/spark-viewer/blob/master/proto/spark.proto). They are untyped, are subject to change at any time, and are not part of this package's API.

### license

MIT
