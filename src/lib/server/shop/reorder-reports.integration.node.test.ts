import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import type { ContentProvider } from "$lib/server/content/types";
import { AdminApiError } from "$lib/server/admin-api/errors";
import {
  getCostMethodViaApi,
  inventoryValueViaApi,
  lowStockViaApi,
  setCostMethodViaApi,
  setReorderViaApi,
  stockMovementsViaApi,
} from "$lib/server/admin-api/stock-reports";
import {
  applyStockImport,
  filterInventoryRows,
  inventoryCounts,
  inventoryCsv,
  loadInventoryRows,
  parseInventoryQuery,
  parseStockCsv,
  planStockImport,
  type AdjustDeps,
} from "./inventory-admin";
import {
  loadLowStock,
  parseReorderValue,
  saveReorderSettings,
  suggestReorderQty,
} from "./reorder";
import {
  bangkokDayStart,
  buildInventoryValue,
  listMovementReport,
  movementCsvStream,
  movementSummary,
  parseMovementFilters,
  type MovementFilters,
} from "./stock-reports";

/**
 * #368 part 6: reorder points, the low-stock list, the inventory value
 * and stock movement reports, against real SQLite and the real
 * migrations (0080 included).
 */

const NOW = "2026-12-01T10:00:00.000Z";
let sqlite: Database.Database;
let d1: D1Database;

function seed(
  id: string,
  opts: {
    onHand?: number;
    reserved?: number;
    sku?: string | null;
    vendor?: string | null;
    cost?: number | null;
    point?: number | null;
    qty?: number | null;
    tracked?: boolean;
    location?: string;
  } = {},
) {
  const product = `p-${id}`;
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
    .run(product, `Product ${id}`);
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
      `INSERT INTO shop_inventory_items (id, variant_id, tracked, cost_satang, reorder_point, reorder_qty)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      `i-${id}`,
      id,
      opts.tracked === false ? 0 : 1,
      opts.cost ?? null,
      opts.point ?? null,
      opts.qty ?? null,
    );
  level(id, opts.location ?? "default", opts.onHand ?? 0, opts.reserved ?? 0);
}

function level(id: string, location: string, onHand: number, reserved = 0) {
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_levels (item_id, location_id, on_hand, reserved) VALUES (?, ?, ?, ?)`,
    )
    .run(`i-${id}`, location, onHand, reserved);
}

function location(id: string, name: string) {
  sqlite
    .prepare(
      `INSERT INTO shop_locations (id, name, is_default, active, created_at, updated_at) VALUES (?, ?, 0, 1, ?, ?)`,
    )
    .run(id, name, NOW, NOW);
}

let mv = 0;
function movement(
  variantId: string,
  delta: number,
  reason: string,
  createdAt: string,
  locationId = "default",
) {
  mv += 1;
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_movements (id, variant_id, location_id, delta, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(`m-${mv}`, variantId, locationId, delta, reason, createdAt);
}

function pairTonbab() {
  sqlite
    .prepare(
      `INSERT INTO connectors (id, kind, status, capabilities, created_at, updated_at)
       VALUES ('c1', 'tonbab', 'active', '["inventory.sync"]', ?, ?)`,
    )
    .run(NOW, NOW);
}

function audits(action: string) {
  return sqlite
    .prepare(
      `SELECT entity_id AS entityId, user_id AS userId, metadata FROM audit_log WHERE action = ?`,
    )
    .all(action) as Array<{
    entityId: string;
    userId: string | null;
    metadata: string;
  }>;
}

const item = (id: string) =>
  sqlite
    .prepare(
      `SELECT reorder_point AS point, reorder_qty AS qty FROM shop_inventory_items WHERE variant_id = ?`,
    )
    .get(id) as { point: number | null; qty: number | null };

const key = { id: "key-1", createdBy: "user-1" };

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  mv = 0;
  sqlite
    .prepare(
      `INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES ('user-1', 'Admin', 'a@example.test', 'admin', ?, ?)`,
    )
    .run(NOW, NOW);
});

describe("reorder helpers", () => {
  it("parses values: blank and null clear, undefined leaves alone", () => {
    expect(parseReorderValue(undefined)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(parseReorderValue(null)).toEqual({ ok: true, value: null });
    expect(parseReorderValue(" ")).toEqual({ ok: true, value: null });
    expect(parseReorderValue("12")).toEqual({ ok: true, value: 12 });
    expect(parseReorderValue(0)).toEqual({ ok: true, value: 0 });
    for (const bad of ["-1", "1.5", "x", 2_000_000]) {
      expect(parseReorderValue(bad)).toEqual({ ok: false, error: "bad_value" });
    }
  });

  it("suggests reorder_qty when set, else twice the point net of stock and incoming", () => {
    const base = { reorderPoint: null, reorderQty: null, incoming: 0 };
    expect(suggestReorderQty({ ...base, available: 2 })).toBe(8); // 2×5 − 2
    expect(
      suggestReorderQty({
        ...base,
        reorderPoint: 10,
        available: -3,
        incoming: 4,
      }),
    ).toBe(16);
    expect(suggestReorderQty({ ...base, reorderQty: 24, available: 0 })).toBe(
      24,
    );
    expect(suggestReorderQty({ ...base, available: 4, incoming: 20 })).toBe(1);
  });
});

describe("saveReorderSettings", () => {
  it("writes changed rows in one go, audits each, and skips no-ops", async () => {
    seed("a");
    seed("b", { point: 4 });
    seed("u", { tracked: false });
    const deps = { d1, actorId: "user-1", via: "admin" as const };
    const res = await saveReorderSettings(deps, [
      { variantId: "a", reorderPoint: 10, reorderQty: 30 },
      { variantId: "b", reorderPoint: 4 },
      { variantId: "u", reorderPoint: 1 },
      { variantId: "nope", reorderPoint: 1 },
      { variantId: "a", reorderPoint: -1 },
    ]);
    expect(res.map((r) => (r.ok ? r.changed : r.error))).toEqual([
      true,
      false,
      "not_found",
      "not_found",
      "bad_value",
    ]);
    expect(item("a")).toEqual({ point: 10, qty: 30 });
    expect(item("b")).toEqual({ point: 4, qty: null });
    const rows = audits("inventory.reorder_updated");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entityId: "a", userId: "user-1" });
    expect(JSON.parse(rows[0].metadata)).toMatchObject({
      via: "admin",
      before: { reorderPoint: null, reorderQty: null },
      after: { reorderPoint: 10, reorderQty: 30 },
    });
    // null clears; undefined leaves the other field alone.
    await saveReorderSettings(deps, [{ variantId: "a", reorderPoint: null }]);
    expect(item("a")).toEqual({ point: null, qty: 30 });
  });

  it("refuses SKU'd variants while Tonbab owns stock, but not SKU-less ones", async () => {
    seed("a");
    seed("n", { sku: null });
    pairTonbab();
    const res = await saveReorderSettings(
      { d1, actorId: null, via: "admin_api", apiKeyId: "k" },
      [
        { variantId: "a", reorderPoint: 3 },
        { variantId: "n", reorderPoint: 3 },
      ],
    );
    expect(res.map((r) => (r.ok ? "ok" : r.error))).toEqual(["managed", "ok"]);
    expect(item("a").point).toBeNull();
  });
});

describe("low stock", () => {
  it("compares available over every location with the own point or the store line", async () => {
    location("wh", "Warehouse");
    seed("a", { onHand: 3 }); // store line 5 → low
    level("a", "wh", 1); // 4 in total
    seed("b", { onHand: 3, point: 2 }); // own point 2 → not low
    seed("c", { onHand: 9, reserved: 2, point: 8, qty: 12 }); // 7 ≤ 8 → low
    seed("d", { onHand: 20 });
    seed("u", { onHand: 0, tracked: false });
    sqlite
      .prepare(
        `INSERT INTO shop_purchase_orders (id, number, status, location_id, currency, created_at, updated_at)
         VALUES ('po1', 'PO-0001', 'ordered', 'default', 'THB', ?, ?)`,
      )
      .run(NOW, NOW);
    sqlite
      .prepare(
        `INSERT INTO shop_purchase_order_lines (id, purchase_order_id, variant_id, title, qty_ordered, qty_received, position)
         VALUES ('pl1', 'po1', 'a', 'A', 2, 0, 0)`,
      )
      .run();
    const low = await loadLowStock(d1, { locale: "en", limit: 10 });
    expect(low.total).toBe(2);
    expect(
      low.rows.map((r) => [
        r.variantId,
        r.available,
        r.point,
        r.incoming,
        r.suggestedQty,
      ]),
    ).toEqual([
      ["a", 4, 5, 2, 4], // 2×5 − 4 − 2
      ["c", 7, 8, 0, 12], // reorder qty
    ]);
    const one = await loadLowStock(d1, { locale: "en", limit: 1 });
    expect(one).toMatchObject({ total: 2, rows: [{ variantId: "a" }] });
  });

  it("drives the Inventory page's low filter and the reorder columns in the CSV", async () => {
    seed("a", { onHand: 4 }); // low on the store line
    seed("b", { onHand: 4, point: 3 }); // not low on its own point
    seed("c", { onHand: 9, point: 10, qty: 6 }); // low on its own point
    const rows = await loadInventoryRows(d1, "en");
    const q = parseInventoryQuery(new URLSearchParams("stock=low"));
    expect(filterInventoryRows(rows, q).map((r) => r.variantId)).toEqual([
      "a",
      "c",
    ]);
    expect(inventoryCounts(rows)).toMatchObject({ low: 2, out: 0 });
    const csv = inventoryCsv(rows).split("\r\n");
    expect(csv[0]).toBe(
      "﻿sku,product,variant,location,on_hand,committed,available,incoming,reorder_point,reorder_qty",
    );
    expect(csv.find((l) => l.startsWith("SKU-C"))).toMatch(/,10,6$/);
  });
});

describe("stock CSV with reorder columns", () => {
  const deps = (): AdjustDeps => ({
    env: { DB: d1 } as unknown as App.Platform["env"],
    platform: undefined,
    content: {
      listWebhooksByEvent: async () => [],
    } as unknown as ContentProvider,
    actorId: "user-1",
    via: "csv_import",
  });

  it("plans and applies reorder changes, with or without on_hand", async () => {
    location("wh", "Warehouse");
    seed("a", { onHand: 5 });
    level("a", "wh", 2);
    seed("b", { onHand: 1, point: 4 });
    const parsed = parseStockCsv(
      "sku,location,reorder_point,reorder_qty\r\nSKU-A,,8,20\r\nSKU-A,Warehouse,8,\r\nSKU-B,,,\r\nSKU-A,wh,9,\r\nSKU-B,wh,x,\r\n",
    );
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = await planStockImport(d1, "en", parsed.rows);
    expect(
      plan.rows.map((r) => [
        r.line,
        r.kind,
        r.error ?? null,
        r.reorder ?? null,
      ]),
    ).toEqual([
      [
        2,
        "update",
        null,
        { fromPoint: null, fromQty: null, toPoint: 8, toQty: 20 },
      ],
      // Same SKU, same point; the blank qty differs from row 2 → conflict.
      [3, "error", "reorder_conflict", null],
      // Blank cells clear: point 4 → store line.
      [
        4,
        "update",
        null,
        { fromPoint: 4, fromQty: null, toPoint: null, toQty: null },
      ],
      [5, "error", "duplicate_sku", null],
      [6, "error", "bad_reorder", null],
    ]);
    const done = await applyStockImport(deps(), plan);
    expect(done).toEqual({ updated: 2, failed: [] });
    expect(item("a")).toEqual({ point: 8, qty: 20 });
    expect(item("b")).toEqual({ point: null, qty: null });
    const rows = audits("inventory.reorder_updated");
    expect(rows.map((r) => JSON.parse(r.metadata).via)).toEqual([
      "csv_import",
      "csv_import",
    ]);
  });

  it("an export round-trips as unchanged; a file needs on_hand or a reorder column", async () => {
    seed("a", { onHand: 5, point: 3 });
    const parsed = parseStockCsv(
      inventoryCsv(await loadInventoryRows(d1, "en")),
    );
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = await planStockImport(d1, "en", parsed.rows);
    expect(plan.counts).toEqual({ update: 0, unchanged: 1, error: 0 });
    expect(parseStockCsv("sku,product\r\nA,x\r\n")).toEqual({
      ok: false,
      error: "no_on_hand_column",
    });
  });

  it("marks reorder changes on managed SKUs as errors while Tonbab owns stock", async () => {
    seed("a", { onHand: 5 });
    pairTonbab();
    const parsed = parseStockCsv("sku,on_hand,reorder_point\r\nSKU-A,5,9\r\n");
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = await planStockImport(d1, "en", parsed.rows);
    expect(plan.rows[0]).toMatchObject({ kind: "error", error: "managed" });
  });
});

describe("inventory value", () => {
  it("sums on hand × cost by location and by vendor, counting items without a cost", async () => {
    location("wh", "Warehouse");
    seed("a", { onHand: 10, cost: 5000, vendor: "Acme" }); // ฿50 × 10
    level("a", "wh", 4);
    seed("b", { onHand: 3, cost: null, vendor: "Acme" });
    seed("c", { onHand: 2, cost: 12000, vendor: null });
    seed("d", { onHand: -2, cost: 1000 }); // negative: left out
    seed("u", { onHand: 50, cost: 100, tracked: false }); // untracked: left out
    const byLoc = await buildInventoryValue(d1, { by: "location" });
    expect(
      byLoc.rows.map((r) => [
        r.key,
        r.label,
        r.items,
        r.units,
        r.valueSatang,
        r.missingCost,
      ]),
    ).toEqual([
      ["default", "Main location", 3, 15, 74000, 1],
      ["wh", "Warehouse", 1, 4, 20000, 0],
    ]);
    expect(byLoc.totals).toEqual({
      items: 3,
      units: 19,
      valueSatang: 94000,
      missingCost: 1,
    });
    const byVendor = await buildInventoryValue(d1, { by: "vendor" });
    expect(byVendor.rows.map((r) => [r.key, r.units, r.valueSatang])).toEqual([
      ["Acme", 17, 70000],
      [null, 2, 24000],
    ]);
    const atWh = await buildInventoryValue(d1, {
      by: "vendor",
      location: "wh",
    });
    expect(atWh).toMatchObject({
      location: "wh",
      totals: { units: 4, valueSatang: 20000 },
    });
    const api = await inventoryValueViaApi(
      d1,
      new URL("https://x/api?by=vendor"),
    );
    expect(api).toMatchObject({
      by: "vendor",
      currency: "THB",
      totals: { units: 19, value_satang: 94000, items_without_cost: 1 },
    });
  });
});

describe("stock movement report", () => {
  const f = (extra: Partial<MovementFilters> = {}): MovementFilters => ({
    from: "2026-11-01",
    to: "2026-11-30",
    reason: null,
    location: null,
    variantId: null,
    ...extra,
  });

  it("uses Bangkok days and pages newest first with a keyset cursor", async () => {
    seed("a");
    seed("b");
    // 31 Oct 17:30 UTC is 1 Nov 00:30 in Bangkok: inside the range.
    movement("a", 5, "po_receive", "2026-10-31T17:30:00.000Z");
    // 31 Oct 16:59 UTC is still 31 Oct in Bangkok: outside.
    movement("a", 1, "count", "2026-10-31T16:59:00.000Z");
    for (let i = 0; i < 5; i++) {
      movement("b", -1, "sale", `2026-11-10T0${i}:00:00.000Z`);
    }
    movement("a", -2, "adjust_damaged", "2026-11-10T04:00:00.000Z", "default");
    expect(bangkokDayStart("2026-11-01")).toBe("2026-10-31T17:00:00.000Z");
    const p1 = await listMovementReport(d1, f(), { locale: "en", limit: 4 });
    // Same second: the later row (higher rowid) comes first.
    expect(p1.rows.map((r) => r.delta)).toEqual([-2, -1, -1, -1]);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await listMovementReport(d1, f(), {
      locale: "en",
      limit: 4,
      cursor: p1.nextCursor,
    });
    expect(p2.rows.map((r) => [r.reason, r.delta])).toEqual([
      ["sale", -1],
      ["sale", -1],
      ["po_receive", 5],
    ]);
    expect(p2.nextCursor).toBeNull();
    expect(p1.rows[1]).toMatchObject({
      sku: "SKU-B",
      productTitle: "Product b",
    });
  });

  it("filters by reason, location and variant, and sums in SQL", async () => {
    location("wh", "Warehouse");
    seed("a");
    seed("b");
    movement("a", 10, "po_receive", "2026-11-02T03:00:00.000Z");
    movement("a", -3, "transfer_out", "2026-11-03T03:00:00.000Z");
    movement("a", 3, "transfer_in", "2026-11-04T03:00:00.000Z", "wh");
    movement("b", -1, "sale", "2026-11-05T03:00:00.000Z");
    const only = async (extra: Partial<MovementFilters>) =>
      (await listMovementReport(d1, f(extra), { locale: "en" })).rows.map(
        (r) => r.reason,
      );
    expect(await only({ reason: "sale" })).toEqual(["sale"]);
    expect(await only({ location: "wh" })).toEqual(["transfer_in"]);
    expect(await only({ variantId: "a" })).toEqual([
      "transfer_in",
      "transfer_out",
      "po_receive",
    ]);
    const sum = await movementSummary(d1, f());
    expect(sum.totals).toEqual({ movements: 4, unitsIn: 13, unitsOut: 4 });
    expect(sum.rows.find((r) => r.reason === "po_receive")).toEqual({
      reason: "po_receive",
      movements: 1,
      unitsIn: 10,
      unitsOut: 0,
    });
  });

  it("streams the CSV in pages and parses filters safely", async () => {
    seed("a");
    for (let i = 0; i < 3; i++) {
      movement("a", 1, "adjust_received", `2026-11-0${i + 1}T03:00:00.000Z`);
    }
    const bytes = await new Response(
      movementCsvStream(d1, f(), "en"),
    ).arrayBuffer();
    // Keep the BOM (Excel needs it to read Thai as UTF-8).
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    const lines = text.replace(/\r\n$/, "").split("\r\n");
    expect(lines[0]).toBe(
      "﻿date,sku,product,variant,location,reason,change,reference,note,by",
    );
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe(
      "2026-11-03 10:00,SKU-A,Product a,,Main location,adjust_received,1,,,",
    );
    const parsed = parseMovementFilters(
      new URLSearchParams("from=2026-12-31&to=2026-01-01&reason=nope"),
      new Date(NOW),
    );
    expect(parsed).toMatchObject({
      from: "2026-01-01",
      to: "2026-12-31",
      reason: null,
    });
    const long = parseMovementFilters(
      new URLSearchParams("from=2020-01-01&to=2026-12-31"),
    );
    expect(long.from).toBe("2025-12-31");
    const dflt = parseMovementFilters(new URLSearchParams(), new Date(NOW));
    expect(dflt).toMatchObject({ from: "2026-11-02", to: "2026-12-01" });
  });
});

describe("Admin API", () => {
  it("sets reorder settings by SKU, lists low stock, and reports movements", async () => {
    seed("a", { onHand: 2 });
    movement("a", 2, "count", "2026-11-05T03:00:00.000Z");
    expect(
      await setReorderViaApi(d1, key, "SKU-A", {
        reorder_point: 6,
        reorder_qty: 12,
      }),
    ).toMatchObject({
      sku: "SKU-A",
      reorder_point: 6,
      reorder_qty: 12,
      changed: true,
    });
    expect(
      JSON.parse(audits("inventory.reorder_updated")[0].metadata),
    ).toMatchObject({
      via: "admin_api",
      apiKeyId: "key-1",
    });
    const low = await lowStockViaApi(d1, new URL("https://x/api"));
    expect(low).toMatchObject({
      total: 1,
      data: [
        { sku: "SKU-A", available: 2, reorder_point: 6, suggested_qty: 12 },
      ],
    });
    await expect(setReorderViaApi(d1, key, "SKU-A", {})).rejects.toBeInstanceOf(
      AdminApiError,
    );
    await expect(
      setReorderViaApi(d1, key, "SKU-A", { reorder_point: 1.5 }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      setReorderViaApi(d1, key, "NOPE", { reorder_point: 1 }),
    ).rejects.toMatchObject({ status: 404, code: "sku_not_found" });
    pairTonbab();
    await expect(
      setReorderViaApi(d1, key, "SKU-A", { reorder_point: 1 }),
    ).rejects.toMatchObject({ status: 409, code: "conflict" });

    const moves = await stockMovementsViaApi(
      d1,
      new URL("https://x/api?from=2026-11-01&to=2026-11-30&sku=SKU-A"),
    );
    expect(moves).toMatchObject({
      has_more: false,
      data: [{ sku: "SKU-A", delta: 2, reason: "count" }],
      summary: { movements: 1, units_in: 2, units_out: 0 },
    });
    await expect(
      stockMovementsViaApi(d1, new URL("https://x/api?limit=0")),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("reads and sets the cost method, audited", async () => {
    expect(await getCostMethodViaApi(d1)).toEqual({ method: "average" });
    expect(await setCostMethodViaApi(d1, key, { method: "last" })).toEqual({
      method: "last",
    });
    expect(await getCostMethodViaApi(d1)).toEqual({ method: "last" });
    await expect(
      setCostMethodViaApi(d1, key, { method: "fifo" }),
    ).rejects.toMatchObject({ status: 400 });
    const rows = audits("settings.cost_method");
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].metadata)).toMatchObject({
      via: "admin_api",
      method: "last",
      before: "average",
    });
  });
});
