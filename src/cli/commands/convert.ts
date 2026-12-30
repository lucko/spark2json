import { fail, readInput, type InputOptions } from "../util/input.js";

export async function convert(input: string, options: InputOptions & { pretty?: boolean }) {
  try {
    const data = await readInput(input, options);
    console.log(JSON.stringify(data, null, options.pretty ? 2 : undefined));
  } catch (err) {
    fail(err);
  }
}
