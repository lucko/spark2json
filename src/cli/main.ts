#!/usr/bin/env node
import { Command } from "commander";
import { convert } from "./convert.js";
import type { InputOptions } from "./input.js";

const program = new Command()
  .name("spark2json")
  .description("Convert raw spark profiler data to JSON.")
  .option("--schema <file|url>", "protobuf schema to use instead of the spark-viewer default");

program
  .command("convert", { isDefault: true })
  .description("print the JSON for a spark code, or for a local file with --file")
  .argument("<input>", "spark code, or a .sparkprofile/.sparkheap/.sparkhealth path with --file")
  .option("-f, --file", "treat the input as a local file path instead of a spark code")
  .option("--metadata-only", "only include metadata")
  .option("--no-normalize", "leave sampler data in spark's raw flat format")
  .option("--pretty", "pretty-print the JSON output")
  .action(async (input: string, options: InputOptions & { pretty?: boolean }) => {
    await convert(input, { ...options, schema: program.opts().schema });
  });

program
  .command("view")
  .description("explore the data in an interactive collapsible tree")
  .argument("<input>", "spark code, or a .sparkprofile/.sparkheap/.sparkhealth path with --file")
  .option("-f, --file", "treat the input as a local file path instead of a spark code")
  .option("--metadata-only", "only include metadata")
  .option("--no-normalize", "leave sampler data in spark's raw flat format")
  .action(async (input: string, options: InputOptions) => {
    const { view } = await import("./view.js");
    await view(input, { ...options, schema: program.opts().schema });
  });

program
  .command("serve")
  .description("start the HTTP server")
  .option("-p, --port <port>", "port to listen on", "3000")
  .action(async (options: { port: string }) => {
    const { serve } = await import("./serve.js");
    await serve({ port: Number(options.port), schema: program.opts().schema });
  });

await program.parseAsync();
