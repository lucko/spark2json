import { fail, readInput, type InputOptions } from "../util/input.js";
import { select } from "../util/tree.js";

export async function query(
  input: string,
  jsonpath: string,
  options: InputOptions & { pretty?: boolean; maxBytes?: number },
) {
  try {
    const matches = select(await readInput(input, options), jsonpath);
    if (matches.length === 0) {
      return fail(`no match for ${jsonpath}`);
    }

    const text = JSON.stringify(matches.length === 1 ? matches[0] : matches, null, options.pretty ? 2 : undefined);
    const bytes = Buffer.byteLength(text);
    if (options.maxBytes !== undefined && bytes > options.maxBytes) {
      return fail(`result is ${bytes} bytes, over the ${options.maxBytes} byte limit. Narrow the path or use outline`);
    }
    console.log(text);
  } catch (err) {
    fail(err);
  }
}
