/**
 * Column priorities of the orders table (#365): order, total and both
 * statuses always show; the date from a 42rem table; customer and
 * items from 56rem; channel only on the wide 64rem table.
 */
import type { ColumnPriority } from "$lib/components/admin/table-priority";

export const ORDER_COLUMN_PRIORITY = {
  order: 1,
  placed: 2,
  customer: 3,
  total: 1,
  payment: 1,
  fulfillment: 1,
  items: 3,
  channel: 4,
} as const satisfies Record<string, ColumnPriority>;
