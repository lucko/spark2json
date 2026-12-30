const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"];

export const formatNumber = (value: number) => String(Math.round(value * 10) / 10);

export const percentOf = (part: number, whole: number) => `${whole > 0 ? ((part / whole) * 100).toFixed(1) : "0.0"}%`;

export function formatBytes(bytes: number) {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${formatNumber(value)} ${BYTE_UNITS[unit]}`;
}

/** The most text the outline and hotspots commands print. */
const MAX_TEXT_BYTES = 50_000;

/** The lines as one text, leaving off those past the size limit and saying how to see less at once. */
export function boundedText(lines: string[], hint: string) {
  let bytes = 0;
  let shown = 0;
  while (shown < lines.length && bytes + Buffer.byteLength(lines[shown]) < MAX_TEXT_BYTES) {
    bytes += Buffer.byteLength(lines[shown]) + 1;
    shown++;
  }
  if (shown === lines.length) {
    return lines.join("\n");
  }
  return [...lines.slice(0, shown), `… ${lines.length - shown} more lines not shown: ${hint}`].join("\n");
}

/** A value as JSON. Throws a helpful error if it is too big to be held in one string. */
export function jsonText(value: unknown, pretty?: boolean): string {
  try {
    return JSON.stringify(value, null, pretty ? 2 : undefined) ?? "null";
  } catch (err) {
    if (!(err instanceof RangeError)) {
      throw err;
    }
    const hint = pretty ? "Leave out pretty, or ask" : "Ask";
    throw new Error(`the result is too big to turn into JSON. ${hint} for a smaller part of the data`);
  }
}
