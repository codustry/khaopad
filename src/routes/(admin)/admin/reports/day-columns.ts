import type { ColumnPriority } from "$lib/components/admin/table-priority";

/**
 * Column priorities for the daily sales table on /admin/reports.
 *
 * Date, orders and net always show; the rest give way as the table
 * narrows, so it fits a phone without scrolling sideways: gross and VAT
 * from a 672px table, discounts and refunds from 896px.
 */
export const DAY_COLUMN_PRIORITY = {
  date: 1,
  orders: 1,
  gross: 2,
  discounts: 3,
  net: 1,
  vat: 2,
  refunds: 3,
} as const satisfies Record<string, ColumnPriority>;
