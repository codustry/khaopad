/**
 * Discounts list columns (#366).
 *
 * Name, value, status and the row menu always show. Used comes in from a
 * 42rem table (the number merchants check most after status), then type
 * and end date from 56rem, and "combines with" only on the wide table:
 * it matters when stacking rules are set, which most codes never are.
 * Phones get the stacked list, whose meta line carries used and the end.
 */
import type { ColumnPriority } from "$lib/components/admin/table-priority";

export const DISCOUNT_COLUMN_PRIORITY = {
  code: 1,
  kind: 3,
  value: 1,
  used: 2,
  ends: 3,
  combines: 4,
  status: 1,
  actions: 1,
} as const satisfies Record<string, ColumnPriority>;

export type DiscountClass = "product" | "order" | "shipping";

/**
 * The discount classes a promotion stacks with, from its stored
 * `combines_with_json`. NULL, malformed or all-false means "combines
 * with nothing" (v1 rows and the default), which is an empty list.
 */
export function combinesWithClasses(
  raw: string | null | undefined,
): DiscountClass[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as Partial<Record<DiscountClass, unknown>>;
    if (!v || typeof v !== "object") return [];
    return (["product", "order", "shipping"] as const).filter(
      (k) => v[k] === true,
    );
  } catch {
    return [];
  }
}

/** Whether the discount's window has closed at `now`. */
export function hasEnded(
  endsAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  return !!endsAt && endsAt <= now.toISOString();
}
