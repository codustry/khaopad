/**
 * Store Home (#363): sales in Bangkok days, the queues the orders list
 * counts, and next actions from our own tables. Real migrations over
 * better-sqlite3.
 */
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { ShopService } from "$plugins/shop/service";
import { loadStoreHome } from "./store-home";

// 2026-12-25 10:00 in Bangkok = 03:00Z.
const NOW = new Date("2026-12-25T03:00:00Z");

let sqlite: Database.Database;
let d1: D1Database;
let variantId: string;
let productId: string;

function seedOrder(
  id: string,
  createdAt: string,
  o: {
    status?: string;
    financial?: string;
    fulfillment?: string;
    qty?: number;
    total?: number;
  } = {},
) {
  const total = o.total ?? 95000;
  sqlite
    .prepare(
      `INSERT INTO shop_orders (id, order_number, email, status, financial_status, fulfillment_status, channel,
         subtotal_satang, shipping_satang, total_satang, tax_mode, created_at, updated_at)
       VALUES (?, ?, 'buyer@example.com', ?, ?, ?, 'online_store', ?, 0, ?, 'inclusive', ?, ?)`,
    )
    .run(
      id,
      `KHP-${id}`,
      o.status ?? "paid",
      o.financial ?? "paid",
      o.fulfillment ?? "unfulfilled",
      total,
      total,
      createdAt,
      createdAt,
    );
  sqlite
    .prepare(
      `INSERT INTO shop_order_items (id, order_id, variant_id, quantity, title_snapshot,
         price_snapshot_satang, line_subtotal_satang) VALUES (?, ?, ?, ?, 'Tee', ?, ?)`,
    )
    .run(`li_${id}`, id, variantId, o.qty ?? 1, total, total);
}

function seedTx(
  orderId: string,
  o: { provider: string; method?: string; status: string; at: string },
) {
  sqlite
    .prepare(
      `INSERT INTO shop_payment_transactions (id, order_id, provider, method, status, amount_satang, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 95000, ?, ?)`,
    )
    .run(
      `tx_${orderId}_${o.provider}`,
      orderId,
      o.provider,
      o.method ?? null,
      o.status,
      o.at,
      o.at,
    );
}

function setSetting(key: string, value: unknown) {
  sqlite
    .prepare("INSERT OR REPLACE INTO site_settings (key, value) VALUES (?, ?)")
    .run(key, JSON.stringify(value));
}

const run = (env: Record<string, unknown> = {}, canManageSecrets = false) =>
  loadStoreHome({ DB: d1, ...env }, NOW, { locale: "en", canManageSecrets });

beforeEach(async () => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  const svc = new ShopService(d1);
  productId = await svc.createProduct({
    status: "active",
    localizations: { en: { title: "Tee" }, th: { title: "เสื้อยืด" } },
    variants: [{ sku: "TEE", priceSatang: 45000, optionValueIds: [] }],
  });
  variantId = (
    sqlite
      .prepare(`SELECT id FROM shop_product_variants WHERE product_id = ?`)
      .get(productId) as { id: string }
  ).id;
  // Plenty of stock, so stock cards only show where a test asks for them.
  sqlite
    .prepare(
      `UPDATE shop_inventory_levels SET on_hand = 100, reserved = 0
        WHERE item_id = (SELECT id FROM shop_inventory_items WHERE variant_id = ?)`,
    )
    .run(variantId);
});

describe("loadStoreHome sales and queues", () => {
  beforeEach(() => {
    // Today in Bangkok (00:00 Bangkok = 17:00Z the day before).
    seedOrder("a", "2026-12-25T01:00:00.000Z", { qty: 2 });
    seedOrder("b", "2026-12-24T17:30:00.000Z", {
      fulfillment: "fulfilled",
      total: 50000,
    });
    // 23:30 yesterday in Bangkok: not today, inside 7 days.
    seedOrder("c", "2026-12-24T16:30:00.000Z", { qty: 3 });
    // 8 Bangkok days ago: outside 7 days.
    seedOrder("old", "2026-12-17T05:00:00.000Z");
    // Pending: never revenue, counted as unpaid.
    seedOrder("p", "2026-12-25T02:00:00.000Z", {
      status: "pending",
      financial: "pending",
    });
  });

  it("uses Bangkok day boundaries for today and 7 days", async () => {
    const home = await run();
    expect(home.sales.today).toEqual({ orders: 2, revenueSatang: 145000 });
    expect(home.sales.week).toEqual({ orders: 3, revenueSatang: 240000 });
  });

  it("counts the orders list's own queues", async () => {
    const home = await run();
    // a, c and old are paid and unfulfilled.
    expect(home.counts).toMatchObject({ toFulfil: 3, unpaid: 1, refundDue: 0 });
  });

  it("ranks top products over paid orders in the 7 days", async () => {
    const home = await run();
    expect(home.topProducts).toEqual([
      { productId, title: "Tee", units: 6, revenueSatang: 240000 },
    ]);
    const th = await loadStoreHome({ DB: d1 }, NOW, {
      locale: "th",
      canManageSecrets: false,
    });
    expect(th.topProducts[0].title).toBe("เสื้อยืด");
  });
});

describe("loadStoreHome next actions", () => {
  it("says the shop cannot take payment when nothing is on", async () => {
    const home = await run();
    expect(home.payments.methods).toEqual({
      promptpayQr: false,
      card: false,
      promptpayDirect: false,
      cod: false,
    });
    expect(home.actions.map((a) => a.kind)).toEqual(["no_payment_method"]);
  });

  it("drops that card once cash on delivery is on", async () => {
    setSetting("shop.payments.cod", { enabled: true });
    const home = await run();
    expect(home.payments.methods.cod).toBe(true);
    expect(home.actions).toEqual([]);
  });

  it("counts PromptPay orders unpaid for over an hour, not those with a slip", async () => {
    setSetting("shop.payments.cod", { enabled: true });
    const twoHours = "2026-12-25T01:00:00.000Z";
    const tenMinutes = "2026-12-25T02:50:00.000Z";
    for (const [id, at] of [
      ["pp1", twoHours],
      ["pp2", twoHours],
      ["fresh", tenMinutes],
      ["slip", twoHours],
    ] as const) {
      seedOrder(id, at, { status: "pending", financial: "pending" });
      seedTx(id, { provider: "promptpay_direct", status: "pending", at });
    }
    // A Beam QR counts too; a card attempt does not.
    seedOrder("beamqr", twoHours, { status: "pending", financial: "pending" });
    seedTx("beamqr", {
      provider: "beam",
      method: "promptpay",
      status: "pending",
      at: twoHours,
    });
    seedOrder("card", twoHours, { status: "pending", financial: "pending" });
    seedTx("card", {
      provider: "beam",
      method: "card",
      status: "pending",
      at: twoHours,
    });
    sqlite
      .prepare(
        `INSERT INTO shop_slip_checks (id, order_id, source, expected_satang, provider_status, status, created_at, updated_at)
         VALUES ('sc1', 'slip', 'customer', 95000, 'not_configured', 'needs_review', ?, ?)`,
      )
      .run(twoHours, twoHours);

    const home = await run();
    const byKind = Object.fromEntries(home.actions.map((a) => [a.kind, a]));
    expect(byKind.unpaid_promptpay?.count).toBe(3);
    expect(byKind.slips_to_review).toMatchObject({
      count: 1,
      href: "/admin/shop/payments/slips",
    });
    expect(home.counts.slipsToReview).toBe(1);
  });

  it("flags low and out-of-stock products with the products filters' rules", async () => {
    setSetting("shop.payments.cod", { enabled: true });
    sqlite
      .prepare(
        `UPDATE shop_inventory_items SET tracked = 1 WHERE variant_id = ?`,
      )
      .run(variantId);
    sqlite
      .prepare(
        `UPDATE shop_inventory_levels SET on_hand = 3, reserved = 0
          WHERE item_id = (SELECT id FROM shop_inventory_items WHERE variant_id = ?)`,
      )
      .run(variantId);
    let home = await run();
    expect(home.actions.map((a) => [a.kind, a.count])).toEqual([
      ["low_stock", 1],
    ]);
    sqlite.prepare(`UPDATE shop_inventory_levels SET on_hand = 0`).run();
    home = await run();
    expect(home.actions.map((a) => [a.kind, a.href])).toEqual([
      ["out_of_stock", "/admin/shop/products?status=active&stock=out"],
    ]);
  });

  it("flags checkout drop-off from begin_checkout sessions", async () => {
    setSetting("shop.payments.cod", { enabled: true });
    const insert = sqlite.prepare(
      `INSERT INTO events (id, name, ts, session_id) VALUES (?, 'begin_checkout', ?, ?)`,
    );
    for (let i = 0; i < 6; i++) {
      insert.run(`e${i}`, "2026-12-24T05:00:00.000Z", `s${i}`);
    }
    // A repeat in the same session counts once; one outside 7 days not at all.
    insert.run("e-dup", "2026-12-24T06:00:00.000Z", "s0");
    insert.run("e-old", "2026-12-10T06:00:00.000Z", "s-old");
    seedOrder("paid1", "2026-12-24T05:10:00.000Z");
    const home = await run();
    expect(home.funnel).toEqual({ started: 6, paid: 1 });
    expect(
      home.actions.find((a) => a.kind === "checkout_dropoff"),
    ).toMatchObject({ count: 5, started: 6, paid: 1 });
  });

  it("flags a gateway that settles payments without webhooks", async () => {
    const env = {
      BEAM_MERCHANT_ID: "m",
      BEAM_API_KEY: "k",
      BEAM_WEBHOOK_SECRET: "s",
    };
    seedOrder("bp", "2026-12-24T05:00:00.000Z");
    seedTx("bp", {
      provider: "beam",
      method: "promptpay",
      status: "succeeded",
      at: "2026-12-24T05:00:00.000Z",
    });
    let home = await run(env, true);
    expect(home.payments.methods.promptpayQr).toBe(true);
    expect(home.payments.gateways).toEqual([
      { provider: "beam", lastWebhookAt: null },
    ]);
    expect(home.actions.map((a) => [a.kind, a.provider, a.href])).toEqual([
      ["webhook_missing", "beam", "/admin/settings/secrets"],
      ["to_fulfil", undefined, "/admin/shop/orders?view=unfulfilled"],
    ]);

    sqlite
      .prepare(
        `INSERT INTO shop_payment_events (id, provider, source, outcome, created_at)
         VALUES ('pe1', 'beam', 'webhook', 'settled', '2026-12-24T05:01:00.000Z')`,
      )
      .run();
    home = await run(env, true);
    expect(home.payments.gateways[0].lastWebhookAt).toBe(
      "2026-12-24T05:01:00.000Z",
    );
    expect(home.actions.some((a) => a.kind === "webhook_missing")).toBe(false);
  });

  it("survives a database without the analytics events table", async () => {
    setSetting("shop.payments.cod", { enabled: true });
    sqlite.prepare("DROP TABLE events").run();
    const home = await run();
    expect(home.funnel.started).toBeNull();
    expect(home.actions).toEqual([]);
  });
});
