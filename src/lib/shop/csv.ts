/**
 * CSV writing shared by the admin exports (#365). RFC 4180: CRLF line
 * ends, a field is quoted when it holds a comma, quote or line break.
 * Safe in the browser and on the server.
 */
export type CsvValue = string | number | null | undefined;

export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  // Spreadsheet formula injection: a text cell starting with = + - @
  // runs as a formula in Excel / Sheets. Numbers stay as they are.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A whole file. Starts with a BOM so Excel reads Thai as UTF-8. */
export function toCsv(
  header: readonly string[],
  rows: readonly (readonly CsvValue[])[],
): string {
  return (
    "﻿" +
    [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") +
    "\r\n"
  );
}
