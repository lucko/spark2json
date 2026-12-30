declare module "pbf" {
  export default class Pbf {
    constructor(buffer: Uint8Array);
  }
}

declare module "pbf/compile.js" {
  const compile: (schema: unknown) => Record<string, { read(pbf: unknown): object }>;
  export default compile;
}

declare module "protocol-buffers-schema" {
  const schema: { parse(proto: string | Buffer): unknown };
  export default schema;
}

declare module "jsonpath-plus" {
  export class JSONPath {
    constructor(options: { path: string; json: object; wrap?: boolean; preventEval?: boolean });
  }
}
