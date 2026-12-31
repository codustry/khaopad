/**
 * #364: a store with orders but no articles must not be treated as a
 * fresh install, so its sales section renders. A website with no
 * articles still gets the single start instruction. Runs the real
 * dashboard loader against the real migrations.
 */
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { D1ContentProvider } from "$lib/server/content/providers/d1";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { load } from "./+page.server";

let sqlite: Database.Database;
let d1: D1Database;

const user = {
  id: "admin1",
  role: "super_admin",
  email: "a@example.com",
  name: "Admin",
};

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  sqlite
    .prepare(
      `INSERT INTO users (id, name, email, email_verified, role, created_at, updated_at)
       VALUES ('admin1', 'Admin', 'a@example.com', 1, 'super_admin', '2026-01-01', '2026-01-01')`,
    )
    .run();
});

function enableShop() {
  sqlite
    .prepare(
      "INSERT OR REPLACE INTO site_settings (key, value) VALUES ('enabledPlugins', ?)",
    )
    .run(JSON.stringify(["shop"]));
}

function addOrder(n: number) {
  const at = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_orders
         (id, order_number, email, status, financial_status, fulfillment_status,
          provider_name, subtotal_satang, total_satang, created_at, updated_at)
       VALUES (?, ?, 'buyer@example.com', 'paid', 'paid', 'unfulfilled', 'beam', 25000, 25000, ?, ?)`,
    )
    .run(`o${n}`, `KHP-2026-${n}`, at, at);
}

async function runLoad() {
  const content = new D1ContentProvider(d1);
  const event = {
    locals: {
      user,
      content,
      media: { list: async () => [] },
      locale: "en",
    },
    platform: { env: { DB: d1 } },
  };
  // The loader only reads locals + platform.
  return (await load(event as never)) as {
    fresh: boolean;
    siteType: string;
    shop: {
      recentOrders: unknown[];
      home: { counts: { toFulfil: number }; actions: Array<{ kind: string }> };
    } | null;
  };
}

describe("dashboard fresh-install rule (#364)", () => {
  it("shows the shop section for a store with orders and no articles", async () => {
    enableShop();
    addOrder(1);
    addOrder(2);
    const data = await runLoad();
    expect(data.siteType).toBe("store");
    expect(data.fresh).toBe(false);
    expect(data.shop?.recentOrders).toHaveLength(2);
    // #363 Store Home: the paid, unshipped orders are next actions.
    expect(data.shop?.home.counts.toFulfil).toBe(2);
    expect(data.shop?.home.actions.map((a) => a.kind)).toContain("to_fulfil");
  });

  it("still treats an empty store as fresh", async () => {
    enableShop();
    const data = await runLoad();
    expect(data.siteType).toBe("store");
    expect(data.fresh).toBe(true);
  });

  it("keeps the single instruction for a website with no articles", async () => {
    const data = await runLoad();
    expect(data.siteType).toBe("website");
    expect(data.fresh).toBe(true);
    expect(data.shop).toBeNull();
  });
});
