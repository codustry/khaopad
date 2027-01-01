/**
 * Storefront spec rows (#386): the product page's datasheet, reduced to
 * plain strings server-side so the page ships no attribute machinery.
 */
export interface StorefrontSpecRow {
  /** attribute key + qualifier; stable across variants for keyed lists. */
  id: string;
  label: string;
  value: string;
}

interface DatasheetRowLike {
  attributeKey: string;
  label: string;
  qualifier: string | null;
  dataType: string;
  displayValue: string | number | boolean | string[] | null;
  standardValue: number | null;
  standardValueMax: number | null;
  unit: string | null;
}

/**
 * One row as a shopper reads it: "0.5 mbar", "22–25 kg", "Yes",
 * "oil_free, quiet". A range's upper bound is converted back to the
 * authored unit from the standard-unit ratio, so both ends match.
 */
export function specRowText(
  row: DatasheetRowLike,
  words: { yes: string; no: string },
): string {
  const v = row.displayValue;
  if (row.dataType === "boolean") return v === true ? words.yes : words.no;
  if (Array.isArray(v)) return v.join(", ");
  if (v === null || v === "") return "—";
  let text = String(v);
  if (
    typeof v === "number" &&
    row.standardValue !== null &&
    row.standardValueMax !== null &&
    row.standardValueMax !== row.standardValue &&
    row.standardValue !== 0
  ) {
    const max = Number(
      ((v * row.standardValueMax) / row.standardValue).toPrecision(12),
    );
    text = `${text}–${max}`;
  }
  return row.unit ? `${text} ${row.unit}` : text;
}

export function storefrontSpecRows(
  groups: { rows: DatasheetRowLike[] }[],
  words: { yes: string; no: string },
): StorefrontSpecRow[] {
  return groups.flatMap((g) =>
    g.rows.map((r) => ({
      id: `${r.attributeKey}|${r.qualifier ?? ""}`,
      label: r.qualifier ? `${r.label} (${r.qualifier})` : r.label,
      value: specRowText(r, words),
    })),
  );
}
