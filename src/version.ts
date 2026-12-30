import { createRequire } from "node:module";

export const { version: VERSION } = createRequire(import.meta.url)("../package.json") as { version: string };

/** The user agent for downloads, which tells the content service how spark2json is being used. */
export const userAgent = (mode?: "cli" | "server" | "mcp") => `spark2json${mode ? `-${mode}` : ""}/${VERSION}`;
