import { fail, readInput, type InputOptions } from "../util/input.js";
import { childPath, isContainer, preview, ROOT_PATH, select, summary } from "../util/tree.js";

export interface OutlineOptions extends InputOptions {
  depth: number;
  limit: number;
  offset: number;
  maxString: number;
}

export async function outline(input: string, path: string = ROOT_PATH, options: OutlineOptions) {
  try {
    const matches = select(await readInput(input, options), path);
    if (matches.length !== 1) {
      return fail(`${path} must match exactly one value, it matched ${matches.length}`);
    }

    const lines: string[] = [];
    const describe = (value: unknown, inArray: boolean) => {
      if (isContainer(value)) {
        return summary(value) + (inArray ? "  " + preview(value) : "");
      }
      if (typeof value !== "string") {
        return String(value);
      }
      const text = JSON.stringify(value.slice(0, options.maxString));
      return value.length > options.maxString ? `${text}… (${value.length} chars)` : text;
    };

    const walk = (value: unknown, valuePath: string, depth: number, offset: number, indent: string) => {
      if (!isContainer(value) || depth === 0) {
        return;
      }
      const isArray = Array.isArray(value);
      const entries = Object.entries(value);

      for (const [key, child] of entries.slice(offset, offset + options.limit)) {
        const childP = childPath(valuePath, key, isArray);
        lines.push(`${indent}${childP} ${describe(child, isArray)}`.trimEnd());
        walk(child, childP, depth - 1, 0, indent + "  ");
      }
      
      const next = offset + options.limit;
      if (entries.length > next) {
        lines.push(`${indent}… ${entries.length - next} more (outline ${valuePath} --offset ${next})`);
      }
    };

    lines.push(`${path} ${describe(matches[0], false)}`);
    walk(matches[0], path, options.depth, options.offset, "  ");
    console.log(lines.join("\n"));
  } catch (err) {
    fail(err);
  }
}
