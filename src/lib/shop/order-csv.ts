/**
 * Columns of the orders CSV (#365). One definition for the full-list
 * export (/admin/shop/orders/export.csv) and the selected-rows download
 * on the list page, so both files open the same way.
 */
import type { CsvValue } from "./csv";

export const ORDER_CSV_HEADER = [
  "order",
  "date",
  "customer",
  "email",
  "total_thb",
  "payment",
  "fulfillment",
  "items",
  "channel",
] as const;

export type OrderCsvSource = {
  orderNumber: string;
  createdAt: string;
  customerName: string | null;
  email: string;
  totalSatang: number;
  financialStatus: string;
  fulfillmentStatus: string;
  itemCount: number;
  channel: string;
};

export function orderCsvRecord(o: OrderCsvSource): CsvValue[] {
  return [
    o.orderNumber,
    o.createdAt,
    o.customerName,
    o.email,
    (o.totalSatang / 100).toFixed(2),
    o.financialStatus,
    o.fulfillmentStatus,
    o.itemCount,
    o.channel,
  ];
}
