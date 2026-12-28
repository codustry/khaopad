/**
 * Column priorities of the products table (#365). Lower-priority
 * columns give way first as the table narrows (see table-priority.ts):
 * name, status, price and the row menu always show; stock and
 * languages from a 56rem table; type and margin from 64rem; vendor,
 * which the title cell already shows underneath, only from 80rem.
 */
import type { ColumnPriority } from "$lib/components/admin/table-priority";

export const PRODUCT_COLUMN_PRIORITY = {
  title: 1,
  status: 1,
  inventory: 3,
  price: 1,
  margin: 4,
  type: 4,
  vendor: 5,
  languages: 3,
  actions: 1,
} as const satisfies Record<string, ColumnPriority>;

/** "32%", or "28–35%" when the variants differ. Null: no cost yet. */
export function marginLabel(
  minBp: number | null,
  maxBp: number | null,
  formatPercent: (bp: number) => string,
): string | null {
  if (minBp === null || maxBp === null) return null;
  const lo = formatPercent(minBp);
  const hi = formatPercent(maxBp);
  // 5,340 and 5,349 basis points both read "53%": one number, not "53%–53%".
  return lo === hi ? lo : `${lo}–${hi}`;
}
