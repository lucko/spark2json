import { fail, readInput, type InputOptions } from "./input.js";

interface Row {
  key: string;
  value: unknown;
  path: string;
  depth: number;
  inArray: boolean;
}

type Part = [text: string, style?: string];

export async function view(input: string, options: InputOptions) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) {
    return fail("view needs an interactive terminal");
  }

  let data;
  try {
    console.error("loading...");
    data = await readInput(input, options);
  } catch (err) {
    return fail(err);
  }

  const expanded = new Set([ROOT_PATH]);
  let rows = buildRows(data, expanded);
  let cursor = 0;
  let top = 0;

  const rowLine = (row: Row, selected: boolean) => {
    const { value } = row;
    const hasChildren = isContainer(value) && size(value) > 0;
    const marker = hasChildren ? (expanded.has(row.path) ? MARKER.expanded : MARKER.collapsed) : MARKER.leaf;
    const parts: Part[] = [[INDENT.repeat(row.depth) + marker + " "], [row.key, STYLE.key], [": "]];
    if (isContainer(value)) {
      parts.push([summary(value), STYLE.dim]);
      if (row.inArray && !expanded.has(row.path)) parts.push([INDENT + preview(value), STYLE.preview]);
    } else if (typeof value === "string") {
      parts.push([JSON.stringify(value.slice(0, stdout.columns)), STYLE.string]);
    } else {
      parts.push([String(value), typeof value === "number" ? STYLE.number : STYLE.literal]);
    }
    return paint(parts, stdout.columns, selected);
  };

  const render = () => {
    const height = stdout.rows - CHROME_ROWS;
    top = Math.max(0, Math.min(top, cursor), cursor - height + 1);
    const body = rows.slice(top, top + height).map((row, i) => rowLine(row, top + i === cursor));
    while (body.length < height) body.push("");
    const header = paint([[rows[cursor].path, STYLE.bold]], stdout.columns, false);
    const footer = paint([[` ${cursor + 1}/${rows.length}  ${FOOTER_HINTS}`, STYLE.dim]], stdout.columns, false);
    const lines = [header, ...body, footer].map((line) => line + ANSI.clearToLineEnd);
    stdout.write(ANSI.home + lines.join("\r\n"));
  };

  const setExpanded = (row: Row, open: boolean) => {
    if (!isContainer(row.value) || expanded.has(row.path) === open) return false;
    if (open) expanded.add(row.path);
    else expanded.delete(row.path);
    rows = buildRows(data, expanded);
    return true;
  };

  const move = (to: number) => {
    cursor = Math.max(0, Math.min(rows.length - 1, to));
  };

  const parentOf = (index: number) => {
    let i = index;
    while (i > 0 && rows[i].depth >= rows[index].depth) i--;
    return i;
  };

  const handle = (key: string) => {
    const row = rows[cursor];
    const page = stdout.rows - CHROME_ROWS;
    const is = (group: string[]) => group.includes(key);
    if (is(KEYS.quit)) return true;
    if (is(KEYS.up)) move(cursor - 1);
    else if (is(KEYS.down)) move(cursor + 1);
    else if (is(KEYS.pageUp)) move(cursor - page);
    else if (is(KEYS.pageDown)) move(cursor + page);
    else if (is(KEYS.top)) move(0);
    else if (is(KEYS.bottom)) move(rows.length - 1);
    else if (is(KEYS.expand)) setExpanded(row, true) || move(cursor + 1);
    else if (is(KEYS.collapse)) setExpanded(row, false) || move(parentOf(cursor));
    else if (is(KEYS.toggle)) setExpanded(row, !expanded.has(row.path));
  };

  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    stdout.write(ANSI.leaveAltScreen);
    stdin.setRawMode(false);
  };
  process.once("exit", restore);
  process.once("SIGTERM", () => process.exit(SIGTERM_EXIT_CODE));

  stdout.write(ANSI.enterAltScreen);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  stdout.on("resize", render);
  render();

  await new Promise<void>((resolve) => {
    stdin.on("data", (chunk: string) => {
      for (const key of chunk.match(KEY_PATTERN) ?? []) {
        if (handle(key)) return resolve();
      }
      render();
    });
  });
  restore();
  stdin.pause();
  stdout.off("resize", render);
}

const ESC = "\x1b";

const ANSI = {
  home: `${ESC}[H`,
  clearToLineEnd: `${ESC}[K`,
  enterAltScreen: `${ESC}[?1049h${ESC}[?25l`,
  leaveAltScreen: `${ESC}[?25h${ESC}[?1049l`,
  selectedBackground: `${ESC}[48;5;238m`,
  defaultBackground: `${ESC}[49m`,
};

const STYLE = { bold: "1", dim: "2", key: "36", string: "32", number: "33", literal: "35", preview: "33" };
const RESET_INTENSITY = "22";
const DEFAULT_FOREGROUND = "39";

const MARKER = { expanded: "▾", collapsed: "▸", leaf: " " };
const INDENT = "  ";
const ELLIPSIS = "…";
const CHROME_ROWS = 2;
const PREVIEW_MAX_FIELDS = 3;
const SIGTERM_EXIT_CODE = 143;
const ROOT_PATH = "$";

const KEY_PATTERN = new RegExp(`${ESC}\\[[0-9;]*[A-Za-z~]|${ESC}O.|[\\s\\S]`, "g");

const KEYS = {
  up: [`${ESC}[A`, `${ESC}OA`, "k"],
  down: [`${ESC}[B`, `${ESC}OB`, "j"],
  pageUp: [`${ESC}[5~`],
  pageDown: [`${ESC}[6~`],
  top: [`${ESC}[H`, `${ESC}[1~`, "g"],
  bottom: [`${ESC}[F`, `${ESC}[4~`, "G"],
  expand: [`${ESC}[C`, `${ESC}OC`, "l"],
  collapse: [`${ESC}[D`, `${ESC}OD`, "h"],
  toggle: ["\r", " "],
  quit: ["q", ESC, "\x03"],
};

const FOOTER_HINTS = "↑↓ move  →← expand/collapse  enter toggle  g/G top/bottom  q quit";

const isContainer = (value: unknown): value is object => typeof value === "object" && value !== null;

function buildRows(root: unknown, expanded: Set<string>): Row[] {
  const rows: Row[] = [];
  const walk = (key: string, value: unknown, path: string, depth: number, inArray: boolean) => {
    rows.push({ key, value, path, depth, inArray });
    if (isContainer(value) && expanded.has(path)) {
      const isArray = Array.isArray(value);
      for (const [k, v] of Object.entries(value)) {
        walk(k, v, `${path}.${k}`, depth + 1, isArray);
      }
    }
  };
  walk(ROOT_PATH, root, ROOT_PATH, 0, false);
  return rows;
}

const size = (value: object) => (Array.isArray(value) ? value.length : Object.keys(value).length);

function summary(value: object) {
  const n = size(value).toLocaleString();
  return Array.isArray(value) ? `[${n} ${n === "1" ? "item" : "items"}]` : `{${n} ${n === "1" ? "key" : "keys"}}`;
}

const isIdentifier = (key: string) =>
  key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s_-]+/)
    .some((word) => word === "id" || word === "name");

function preview(value: object) {
  const fields: string[] = [];
  for (const [k, v] of Object.entries(value)) {
    if (!isIdentifier(k) || isContainer(v) || v === null || v === "") continue;
    fields.push(`${k}=${typeof v === "string" ? JSON.stringify(v) : v}`);
    if (fields.length === PREVIEW_MAX_FIELDS) break;
  }
  return fields.join(" ");
}

const styleOff = (style: string) =>
  style === STYLE.bold || style === STYLE.dim ? RESET_INTENSITY : DEFAULT_FOREGROUND;

function paint(parts: Part[], width: number, selected: boolean) {
  const total = parts.reduce((sum, [text]) => sum + text.length, 0);
  let room = total > width ? width - 1 : width;
  let line = "";
  for (const [text, style] of parts) {
    const t = text.slice(0, Math.max(0, room));
    room -= t.length;
    line += style && t ? `${ESC}[${style}m${t}${ESC}[${styleOff(style)}m` : t;
  }
  if (total > width) line += ELLIPSIS;
  else if (selected) line += " ".repeat(width - total);
  return selected ? ANSI.selectedBackground + line + ANSI.defaultBackground : line;
}
