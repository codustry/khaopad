/**
 * #366 customers list read model against the real migrations: one row
 * per email (case-insensitive), orders without cancelled-unpaid ones,
 * amount spent net of refunds, last order, subscription from the
 * newsletter or marketing consent, and account-only customers.
 */
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import {
  countCustomerViews,
  countCustomers,
  listCustomers,
  parseCustomerListQuery,
} from "./admin-customers";

let sqlite: Database.Database;
let d1: D1Database;

function order(
  id: string,
  email: string,
  financial: string,
  total: number,
  at: string,
  name?: string,
) {
  sqlite
    .prepare(
      `INSERT INTO shop_orders
         (id, order_number, email, status, financial_status, fulfillment_status,
          provider_name, subtotal_satang, total_satang, shipping_address_json,
          created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'unfulfilled', 'beam', ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      `KHP-${id}`,
      email,
      financial === "cancelled"
        ? "cancelled"
        : financial === "pending"
          ? "pending"
          : "paid",
      financial,
      total,
      total,
      name ? JSON.stringify({ name }) : null,
      at,
      at,
    );
}

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  order(
    "a1",
    "Nok@Example.com",
    "paid",
    100000,
    "2026-03-01T10:00:00Z",
    "นก ใจดี",
  );
  order(
    "a2",
    "nok@example.com",
    "partially_refunded",
    50000,
    "2026-04-01T10:00:00Z",
    "Nok J.",
  );
  order("a3", "nok@example.com", "cancelled", 99900, "2026-05-01T10:00:00Z");
  order("b1", "ben@example.com", "pending", 20000, "2026-02-01T10:00:00Z");
  sqlite
    .prepare(
      `INSERT INTO shop_order_adjustments (id, order_id, kind, amount_satang, created_at)
       VALUES ('adj1', 'a2', 'refund_partial', -10000, '2026-04-02T00:00:00Z')`,
    )
    .run();
  sqlite
    .prepare(
      `INSERT INTO users (id, name, email, email_verified, role, created_at, updated_at)
       VALUES ('c1', 'Mai', 'mai@example.com', 1, 'customer', '2026-01-01', '2026-01-01'),
              ('s1', 'Staff', 'staff@example.com', 1, 'admin', '2026-01-01', '2026-01-01')`,
    )
    .run();
  sqlite
    .prepare(
      `INSERT INTO subscribers (id, email, locale, token, confirmed_at, source, created_at)
       VALUES ('n1', 'nok@example.com', 'th', 't1', '2026-01-01', 'form', '2026-01-01')`,
    )
    .run();
  sqlite
    .prepare(
      `INSERT INTO customer_marketing_consent (email, email_opt_in, updated_at)
       VALUES ('mai@example.com', 1, '2026-01-01')`,
    )
    .run();
});

const q = (s = "") => parseCustomerListQuery(new URLSearchParams(s));

describe("customers list (#366)", () => {
  it("one row per email with orders, net amount spent, last order and subscription", async () => {
    const rows = await listCustomers(d1, q(), { limit: 50, offset: 0 });
    expect(rows.map((r) => r.email)).toEqual([
      "nok@example.com",
      "ben@example.com",
      "mai@example.com", // account only: no order, so last
    ]);
    expect(rows[0]).toEqual({
      email: "nok@example.com",
      name: "Nok J.", // the newest order that carries a name
      orders: 2,
      spentSatang: 100000 + 50000 - 10000,
      lastOrderAt: "2026-05-01T10:00:00Z",
      subscribed: true,
      hasAccount: false,
    });
    expect(rows[1]).toMatchObject({
      orders: 1,
      spentSatang: 0,
      subscribed: false,
    });
    expect(rows[2]).toMatchObject({
      name: "Mai",
      orders: 0,
      lastOrderAt: null,
      subscribed: true,
      hasAccount: true,
    });
    // Staff accounts are not customers.
    expect(rows.some((r) => r.email === "staff@example.com")).toBe(false);
  });

  it("searches, filters by view, sorts and counts", async () => {
    expect(
      (await listCustomers(d1, q("q=nok%20j"), { limit: 50, offset: 0 })).map(
        (r) => r.email,
      ),
    ).toEqual(["nok@example.com"]);
    expect(await countCustomers(d1, q("q=BEN"))).toBe(1);
    expect(await countCustomers(d1, q("view=subscribed"))).toBe(2);
    expect(await countCustomers(d1, q("view=repeat"))).toBe(1);
    const bySpent = await listCustomers(d1, q("sort=spent&dir=desc"), {
      limit: 50,
      offset: 0,
    });
    expect(bySpent[0].email).toBe("nok@example.com");
    expect(await countCustomerViews(d1)).toEqual({
      all: 3,
      subscribed: 2,
      repeat: 1,
      account: 1,
    });
  });

  it("treats a % in the search as text, not a wildcard", async () => {
    expect(await countCustomers(d1, q("q=%25"))).toBe(0);
  });
});
