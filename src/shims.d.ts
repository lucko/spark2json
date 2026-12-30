declare module "protocol-buffers-schema" {
  const schema: { parse(proto: string | Buffer): import("pbf/compile").ProtoSchema };
  export default schema;
}
