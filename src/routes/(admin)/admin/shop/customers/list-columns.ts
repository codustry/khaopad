/**
 * Customers table columns (#366): the customer, orders and amount spent
 * always show; last order from a 42rem table; subscription and account
 * from 56rem. Phones get one card per customer instead.
 */
import type { ColumnPriority } from "$lib/components/admin/table-priority";

export const CUSTOMER_COLUMN_PRIORITY = {
  customer: 1,
  orders: 1,
  spent: 1,
  last: 2,
  subscribed: 3,
  account: 3,
} as const satisfies Record<string, ColumnPriority>;
