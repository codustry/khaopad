/**
 * Orders metric strip (#365): Bangkok-day periods, cancelled orders
 * left out, units summed from the line items. Real migrations over
 * better-sqlite3.
 */
import type Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { ShopService } from "$plugins/shop/service";
import { orderMetrics, parseMetricPeriod } from "./admin-orders";

// 2026-12-25 10:00 in Bangkok = 03:00Z.
const NOW = new Date("2026-12-25T03:00:00Z");

let sqlite: Database.Database;
let db: ReturnType<typeof drizzle>;
let variantId: string;

function seedOrder(
  id: string,
  createdAt: string,
  o: {
    status?: string;
    financial?: string;
    fulfillment?: string;
    qty?: number;
  },
) {
  sqlite
    .prepare(
      `INSERT INTO shop_orders (id, order_number, email, status, financial_status, fulfillment_status, channel,
         subtotal_satang, shipping_satang, total_satang, tax_mode, created_at, updated_at)
       VALUES (?, ?, 'buyer@example.com', ?, ?, ?, 'online_store', 90000, 5000, 95000, 'inclusive', ?, ?)`,
    )
    .run(
      id,
      `KHP-${id}`,
      o.status ?? "paid",
      o.financial ?? "paid",
      o.fulfillment ?? "unfulfilled",
      createdAt,
      createdAt,
    );
  sqlite
    .prepare(
      `INSERT INTO shop_order_items (id, order_id, variant_id, quantity, title_snapshot,
         price_snapshot_satang, line_subtotal_satang) VALUES (?, ?, ?, ?, 'Tee', 45000, 90000)`,
    )
    .run(`li_${id}`, id, variantId, o.qty ?? 1);
}

beforeEach(async () => {
  sqlite = migratedDatabase();
  const d1 = d1Shim(sqlite);
  db = drizzle(d1);
  const svc = new ShopService(d1);
  const productId = await svc.createProduct({
    status: "active",
    localizations: { en: { title: "Tee" } },
    variants: [{ sku: "TEE", priceSatang: 45000, optionValueIds: [] }],
  });
  variantId = (
    sqlite
      .prepare(`SELECT id FROM shop_product_variants WHERE product_id = ?`)
      .get(productId) as { id: string }
  ).id;

  // Today (Bangkok): two live orders and one cancelled.
  seedOrder("a", "2026-12-25T01:00:00.000Z", {
    qty: 2,
    fulfillment: "fulfilled",
  });
  seedOrder("b", "2026-12-24T18:00:00.000Z", {
    financial: "pending",
    status: "pending",
    qty: 3,
  });
  seedOrder("c", "2026-12-25T02:00:00.000Z", {
    status: "cancelled",
    financial: "cancelled",
    qty: 9,
  });
  // Yesterday 23:30 Bangkok: not today, inside 7 days.
  seedOrder("d", "2026-12-24T16:30:00.000Z", { fulfillment: "delivered" });
  // 20 days ago: inside 30 days only.
  seedOrder("e", "2026-12-05T05:00:00.000Z", { qty: 4 });
});

describe("orderMetrics", () => {
  it("counts today's orders in Bangkok time, without cancelled ones", async () => {
    expect(await orderMetrics(db, "today", NOW)).toEqual({
      period: "today",
      orders: 2,
      items: 5,
      fulfilled: 1,
      unpaid: 1,
    });
  });

  it("widens to 7 and 30 days", async () => {
    expect(await orderMetrics(db, "7d", NOW)).toMatchObject({
      orders: 3,
      items: 6,
      fulfilled: 2,
    });
    expect(await orderMetrics(db, "30d", NOW)).toMatchObject({
      orders: 4,
      items: 10,
    });
  });

  it("defaults an unknown period to 7 days", () => {
    expect(parseMetricPeriod("bogus")).toBe("7d");
    expect(parseMetricPeriod(null)).toBe("7d");
    expect(parseMetricPeriod("today")).toBe("today");
  });
});
