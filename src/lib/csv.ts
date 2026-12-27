import { oneLine } from "./format";

/**
 * A spreadsheet runs a cell that starts with one of these as a formula, so a name like
 * =HYPERLINK(...) could send the rest of the sheet somewhere. A leading apostrophe makes it plain text.
 * The wide versions are here because some programs treat them the same.
 */
const FORMULA = /^[=+\-@＝＋－＠]/;

function cell(value: string | number | null): string {
  if (typeof value === "number") return String(value);
  // Line breaks and tabs become spaces first, so they can't hide a formula or start a new cell.
  const text = oneLine(value ?? "");
  return `"${(FORMULA.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
}

/** The mark at the start tells Excel the file is UTF-8, so names with accents survive. */
export const csv = (rows: (string | number | null)[][]): string => `\uFEFF${rows.map((row) => `${row.map(cell).join(",")}\r\n`).join("")}`;
