import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import type { ContentProvider } from "$lib/server/content/types";
import { ledgerMismatches } from "$plugins/shop/inventory-movements";
import {
  adjustStock,
  adjustStockBulk,
  applyStockImport,
  filterInventoryRows,
  inventoryCounts,
  inventoryCsv,
  loadHistory,
  loadInventoryRows,
  parseAdjust,
  parseInventoryQuery,
  parseStockCsv,
  planStockImport,
  type AdjustDeps,
} from "./inventory-admin";
import {
  adjustStockViaApi,
  listMovementsViaApi,
} from "$lib/server/admin-api/stock-ledger";
import { AdminApiError } from "$lib/server/admin-api/errors";

/**
 * #368 part 2: the Inventory page's server side against real SQLite and
 * the real migrations. Every write must land in the ledger, be audited,
 * and be refused while Tonbab owns stock.
 */

const NOW = "2026-12-01T10:00:00.000Z";
let sqlite: Database.Database;
let d1: D1Database;
let deps: AdjustDeps;

function seed(
  id: string,
  opts: {
    onHand?: number;
    reserved?: number;
    sku?: string | null;
    vendor?: string;
    product?: string;
  } = {},
) {
  const product = opts.product ?? `p-${id}`;
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO shop_products (id, slug, status, vendor, created_at, updated_at)
       VALUES (?, ?, 'active', ?, ?, ?)`,
    )
    .run(product, product, opts.vendor ?? null, NOW, NOW);
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO shop_product_localizations (product_id, locale, title) VALUES (?, 'en', ?)`,
    )
    .run(product, `Product ${product}`);
  sqlite
    .prepare(
      `INSERT INTO shop_product_variants (id, product_id, sku, status, title_cached, price_satang)
       VALUES (?, ?, ?, 'active', ?, 1000)`,
    )
    .run(
      id,
      product,
      opts.sku === undefined ? `SKU-${id.toUpperCase()}` : opts.sku,
      `V ${id}`,
    );
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_items (id, variant_id, tracked) VALUES (?, ?, 1)`,
    )
    .run(`i-${id}`, id);
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_levels (item_id, location_id, on_hand, reserved) VALUES (?, 'default', ?, ?)`,
    )
    .run(`i-${id}`, opts.onHand ?? 0, opts.reserved ?? 0);
  if (opts.onHand) {
    sqlite
      .prepare(
        `INSERT INTO shop_inventory_movements (id, variant_id, location_id, delta, reason, created_at)
         VALUES (?, ?, 'default', ?, 'count', ?)`,
      )
      .run(`open-${id}`, id, opts.onHand, NOW);
  }
}

function pairTonbab() {
  sqlite
    .prepare(
      `INSERT INTO connectors (id, kind, status, capabilities, created_at, updated_at)
       VALUES ('c1', 'tonbab', 'active', '["inventory.sync"]', ?, ?)`,
    )
    .run(NOW, NOW);
}

function audits() {
  return sqlite
    .prepare(
      `SELECT action, entity_id AS entityId, metadata FROM audit_log WHERE action = 'inventory.adjusted'`,
    )
    .all() as Array<{ action: string; entityId: string; metadata: string }>;
}

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  for (const u of ["user-1", "user-2"]) {
    sqlite
      .prepare(
        `INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES (?, ?, ?, 'admin', ?, ?)`,
      )
      .run(u, `Admin ${u}`, `${u}@example.test`, NOW, NOW);
  }
  deps = {
    env: { DB: d1 } as unknown as App.Platform["env"],
    platform: undefined,
    content: {
      listWebhooksByEvent: async () => [],
    } as unknown as ContentProvider,
    actorId: null,
    via: "admin",
  };
});

describe("parseAdjust", () => {
  it("accepts adjust-by and set-to with a reason", () => {
    expect(
      parseAdjust({
        variantId: "v",
        mode: "delta",
        qty: "-2",
        reason: "adjust_damaged",
      }),
    ).toMatchObject({
      ok: true,
      // No location: adjustStock uses the fulfilment location.
      input: { mode: "delta", qty: -2, locationId: undefined },
    });
    expect(
      parseAdjust({
        variantId: "v",
        mode: "set",
        qty: "0",
        reason: "count",
        note: " box ",
      }),
    ).toMatchObject({ ok: true, input: { mode: "set", qty: 0, note: "box" } });
  });
  it("refuses zero deltas, negative sets, fractions and unknown reasons", () => {
    const base = { variantId: "v", reason: "count" };
    expect(parseAdjust({ ...base, mode: "delta", qty: "0" })).toEqual({
      ok: false,
      error: "bad_qty",
    });
    expect(parseAdjust({ ...base, mode: "set", qty: "-1" })).toEqual({
      ok: false,
      error: "bad_qty",
    });
    expect(parseAdjust({ ...base, mode: "delta", qty: "1.5" })).toEqual({
      ok: false,
      error: "bad_qty",
    });
    expect(parseAdjust({ ...base, mode: "delta", qty: "" })).toEqual({
      ok: false,
      error: "bad_qty",
    });
    expect(
      parseAdjust({ variantId: "v", mode: "delta", qty: "1", reason: "sale" }),
    ).toEqual({
      ok: false,
      error: "bad_reason",
    });
  });
});

describe("inventory table", () => {
  it("lists tracked variants with committed and available, and filters them", async () => {
    seed("a", { onHand: 10, reserved: 3, vendor: "Acme" });
    seed("b", { onHand: 2, vendor: "Other" });
    seed("c", { onHand: 1, reserved: 1 });
    const rows = await loadInventoryRows(d1, "en");
    expect(rows.find((r) => r.variantId === "a")).toMatchObject({
      onHand: 10,
      reserved: 3,
      available: 7,
      managed: false,
      variantTitle: null,
    });
    const q = (s: string) => parseInventoryQuery(new URLSearchParams(s));
    expect(
      filterInventoryRows(rows, q("stock=out")).map((r) => r.variantId),
    ).toEqual(["c"]);
    expect(
      filterInventoryRows(rows, q("stock=low")).map((r) => r.variantId),
    ).toEqual(["b"]);
    expect(
      filterInventoryRows(rows, q("vendor=Acme")).map((r) => r.variantId),
    ).toEqual(["a"]);
    expect(
      filterInventoryRows(rows, q("q=sku-b")).map((r) => r.variantId),
    ).toEqual(["b"]);
    expect(inventoryCounts(rows)).toEqual({
      all: 3,
      out: 1,
      low: 1,
      units: 13,
    });
    expect(inventoryCsv(rows).split("\r\n")[0]).toBe(
      "﻿sku,product,variant,location,on_hand,committed,available,incoming,reorder_point,reorder_qty",
    );
  });
});

describe("adjustStock", () => {
  it("adjusts by and sets to, writes the ledger with the reason, and audits", async () => {
    seed("a", { onHand: 5 });
    deps.actorId = "user-1";
    const up = await adjustStock(deps, {
      variantId: "a",
      mode: "delta",
      qty: 4,
      reason: "adjust_received",
      note: "Delivery",
    });
    expect(up).toMatchObject({
      ok: true,
      previousOnHand: 5,
      onHand: 9,
      delta: 4,
    });
    const set = await adjustStock(deps, {
      variantId: "a",
      mode: "set",
      qty: 6,
      reason: "count",
    });
    expect(set).toMatchObject({ ok: true, onHand: 6, delta: -3 });
    const hist = await loadHistory(d1, "a");
    expect(hist[0].actorName).toBe("Admin user-1");
    expect(hist.map((h) => [h.delta, h.reason, h.balance])).toEqual([
      [-3, "count", 6],
      [4, "adjust_received", 9],
      [5, "count", 5],
    ]);
    expect(audits()).toHaveLength(2);
    expect(JSON.parse(audits()[0].metadata)).toMatchObject({
      reason: "adjust_received",
      delta: 4,
      newOnHand: 9,
      via: "admin",
    });
    expect(await ledgerMismatches(d1)).toEqual([]);
  });

  it("refuses below zero and unknown variants without writing", async () => {
    seed("a", { onHand: 1 });
    expect(
      await adjustStock(deps, {
        variantId: "a",
        mode: "delta",
        qty: -2,
        reason: "adjust_lost",
      }),
    ).toEqual({ ok: false, variantId: "a", error: "below_zero" });
    expect(
      await adjustStock(deps, {
        variantId: "nope",
        mode: "delta",
        qty: 1,
        reason: "count",
      }),
    ).toEqual({ ok: false, variantId: "nope", error: "not_found" });
    expect(audits()).toHaveLength(0);
  });

  it("is read-only for SKU'd variants while Tonbab owns stock", async () => {
    seed("a", { onHand: 3 });
    seed("b", { onHand: 3, sku: null });
    pairTonbab();
    const rows = await loadInventoryRows(d1, "en");
    expect(rows.find((r) => r.variantId === "a")?.managed).toBe(true);
    expect(rows.find((r) => r.variantId === "b")?.managed).toBe(false);
    expect(
      await adjustStock(deps, {
        variantId: "a",
        mode: "delta",
        qty: 1,
        reason: "count",
      }),
    ).toEqual({ ok: false, variantId: "a", error: "managed" });
    expect(
      await adjustStock(deps, {
        variantId: "b",
        mode: "delta",
        qty: 1,
        reason: "count",
      }),
    ).toMatchObject({ ok: true, onHand: 4 });
  });

  it("bulk applies to each selected row and reports the ones it skipped", async () => {
    seed("a", { onHand: 5 });
    seed("b", { onHand: 0 });
    const res = await adjustStockBulk(deps, ["a:default", "b:default"], {
      mode: "delta",
      qty: -2,
      reason: "adjust_damaged",
    });
    expect(res.map((r) => r.ok)).toEqual([true, false]);
    expect(await ledgerMismatches(d1)).toEqual([]);
  });
});

describe("stock CSV import", () => {
  it("dry run shows the diff and problems; apply writes count movements", async () => {
    seed("a", { onHand: 5 });
    seed("b", { onHand: 2 });
    const csv =
      "sku,product,on_hand\r\nSKU-A,x,8\r\nSKU-B,y,2\r\nSKU-A,x,9\r\nNOPE,z,1\r\nSKU-B2,z,1\r\n,z,1\r\n";
    const parsed = parseStockCsv(csv);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const plan = await planStockImport(d1, "en", parsed.rows);
    expect(plan.rows.map((r) => [r.line, r.kind, r.error ?? null])).toEqual([
      [2, "update", null],
      [3, "unchanged", null],
      [4, "error", "duplicate_sku"],
      [5, "error", "unknown_sku"],
      [6, "error", "unknown_sku"],
      [7, "error", "sku_missing"],
    ]);
    // Dry run wrote nothing.
    expect((await loadHistory(d1, "a")).length).toBe(1);
    const done = await applyStockImport(deps, plan);
    expect(done).toEqual({ updated: 1, failed: [] });
    expect((await loadHistory(d1, "a"))[0]).toMatchObject({
      delta: 3,
      reason: "count",
      refType: "import",
      balance: 8,
    });
    expect(await ledgerMismatches(d1)).toEqual([]);
  });

  it("rejects files without the needed columns and bad quantities", async () => {
    expect(parseStockCsv("sku\r\nA\r\n")).toEqual({
      ok: false,
      error: "no_on_hand_column",
    });
    expect(parseStockCsv("on_hand\r\n1\r\n")).toEqual({
      ok: false,
      error: "no_sku_column",
    });
    expect(parseStockCsv("sku,on_hand\r\n")).toEqual({
      ok: false,
      error: "empty",
    });
    seed("a", { onHand: 5 });
    const parsed = parseStockCsv("sku,on_hand\r\nSKU-A,-1\r\n");
    if (!parsed.ok) throw new Error("parse");
    const plan = await planStockImport(d1, "en", parsed.rows);
    expect(plan.rows[0]).toMatchObject({ kind: "error", error: "bad_qty" });
  });
});

describe("Admin API", () => {
  const apiDeps = () => ({
    env: deps.env,
    content: deps.content,
    platform: undefined,
    apiKey: { id: "key-1", createdBy: "user-2" },
  });

  it("adjusts by SKU with a reason and lists movements", async () => {
    seed("a", { onHand: 5 });
    const res = await adjustStockViaApi(apiDeps(), "SKU-A", {
      delta: -1,
      reason: "adjust_damaged",
      note: "Dropped",
    });
    expect(res).toMatchObject({ on_hand: 4, previous_on_hand: 5, delta: -1 });
    const list = await listMovementsViaApi(
      d1,
      "SKU-A",
      new URL("https://x/api?limit=10"),
    );
    expect(list.data[0]).toMatchObject({
      delta: -1,
      reason: "adjust_damaged",
      ref_type: "api_key",
      ref_id: "key-1",
      balance: 4,
    });
  });

  it("rejects both or neither of delta/set, bad reasons and unknown SKUs", async () => {
    seed("a", { onHand: 5 });
    await expect(
      adjustStockViaApi(apiDeps(), "SKU-A", {
        delta: 1,
        set: 2,
        reason: "count",
      }),
    ).rejects.toBeInstanceOf(AdminApiError);
    await expect(
      adjustStockViaApi(apiDeps(), "SKU-A", { delta: 1, reason: "sale" }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      adjustStockViaApi(apiDeps(), "NOPE", { delta: 1, reason: "count" }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
