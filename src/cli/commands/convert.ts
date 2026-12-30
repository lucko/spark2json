import { fail, readDataInput, type InputOptions } from "../util/input.js";
import { jsonText } from "../util/format.js";

export async function convert(idOrFile: string, options: InputOptions & { pretty?: boolean }) {
  try {
    const data = await readDataInput(idOrFile, options);
    console.log(jsonText(data, options.pretty));
  } catch (err) {
    fail(err);
  }
}
