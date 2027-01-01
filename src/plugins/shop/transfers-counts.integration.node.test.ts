import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import type { ContentProvider } from "$lib/server/content/types";
import { ledgerMismatches } from "./inventory-movements";
import { getTransfer, inTransitByLevel, parseTransferInput } from "./transfers";
import { getStockCount, parseCountScope } from "./stock-counts";
import {
  applyCount,
  cancelCount,
  moveTransfer,
  removeCount,
  removeTransfer,
  saveCounts,
  saveTransfer,
  startStockCount,
  type StockMoveDeps,
} from "$lib/server/shop/stock-ops-admin";
import {
  loadHistory,
  loadInventoryRows,
} from "$lib/server/shop/inventory-admin";
import {
  applyStockCountViaApi,
  createStockCountViaApi,
  createTransferViaApi,
  getStockCountViaApi,
  listTransfersViaApi,
  recordStockCountViaApi,
  transitionTransferViaApi,
} from "$lib/server/admin-api/stock-ops";
import { AdminApiError } from "$lib/server/admin-api/errors";

/**
 * #368 part 5: transfers and stock counts against real SQLite and the
 * real migrations. Every step that moves stock is one batch; the books
 * balance after each; double submits book once; every write is audited
 * and refused while Tonbab owns stock.
 */

const NOW = "2026-12-01T10:00:00.000Z";
let sqlite: Database.Database;
let d1: D1Database;
let deps: StockMoveDeps;

function seed(
  id: string,
  onHand: number,
  opts: { tracked?: boolean; vendor?: string; reserved?: number } = {},
) {
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO shop_products (id, slug, status, vendor, created_at, updated_at) VALUES (?, ?, 'active', ?, ?, ?)`,
    )
    .run(`p-${id}`, `p-${id}`, opts.vendor ?? null, NOW, NOW);
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO shop_product_localizations (product_id, locale, title) VALUES (?, 'en', ?)`,
    )
    .run(`p-${id}`, `Product ${id}`);
  sqlite
    .prepare(
      `INSERT INTO shop_product_variants (id, product_id, sku, status, title_cached, price_satang)
       VALUES (?, ?, ?, 'active', ?, 1000)`,
    )
    .run(id, `p-${id}`, `SKU-${id.toUpperCase()}`, `V ${id}`);
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_items (id, variant_id, tracked) VALUES (?, ?, ?)`,
    )
    .run(`i-${id}`, id, opts.tracked === false ? 0 : 1);
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_levels (item_id, location_id, on_hand, reserved) VALUES (?, 'default', ?, ?)`,
    )
    .run(`i-${id}`, onHand, opts.reserved ?? 0);
  if (onHand) {
    sqlite
      .prepare(
        `INSERT INTO shop_inventory_movements (id, variant_id, location_id, delta, reason, created_at)
         VALUES (?, ?, 'default', ?, 'count', ?)`,
      )
      .run(`open-${id}`, id, onHand, NOW);
  }
}

function addLocation(id: string, name: string, active = true) {
  sqlite
    .prepare(
      `INSERT INTO shop_locations (id, name, is_default, active, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?)`,
    )
    .run(id, name, active ? 1 : 0, NOW, NOW);
}

function onHand(id: string, location = "default"): number {
  const r = sqlite
    .prepare(
      `SELECT l.on_hand AS n FROM shop_inventory_levels l JOIN shop_inventory_items i ON i.id = l.item_id
       WHERE i.variant_id = ? AND l.location_id = ?`,
    )
    .get(id, location) as { n: number } | undefined;
  return r?.n ?? 0;
}

function audits(prefix: string) {
  return sqlite
    .prepare(
      `SELECT action, entity_id AS entityId, metadata FROM audit_log WHERE action LIKE ? ORDER BY rowid`,
    )
    .all(`${prefix}%`) as Array<{
    action: string;
    entityId: string;
    metadata: string;
  }>;
}

function pairTonbab() {
  sqlite
    .prepare(
      `INSERT INTO connectors (id, kind, status, capabilities, created_at, updated_at)
       VALUES ('c1', 'tonbab', 'active', '["inventory.sync"]', ?, ?)`,
    )
    .run(NOW, NOW);
}

async function draft(lines: Array<{ variantId: string; qty: number }>) {
  const res = await saveTransfer(deps, null, {
    fromLocationId: "default",
    toLocationId: "wh",
    lines,
  });
  if (!res.ok) throw new Error(res.error);
  return res.transfer;
}

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  sqlite
    .prepare(
      `INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES ('user-1', 'Admin One', 'a@example.test', 'admin', ?, ?)`,
    )
    .run(NOW, NOW);
  addLocation("wh", "Warehouse");
  deps = {
    d1,
    actorId: "user-1",
    via: "admin",
    env: { DB: d1 } as unknown as App.Platform["env"],
    platform: undefined,
    content: {
      listWebhooksByEvent: async () => [],
    } as unknown as ContentProvider,
  };
});

describe("parsing", () => {
  it("validates a transfer", () => {
    expect(
      parseTransferInput({
        fromLocationId: "a",
        toLocationId: "a",
        lines: [],
      }),
    ).toEqual({ ok: false, error: "same_location" });
    expect(
      parseTransferInput({
        fromLocationId: "a",
        toLocationId: "b",
        lines: [{ variantId: "x", qty: 0 }],
      }),
    ).toEqual({ ok: false, error: "bad_line" });
    expect(
      parseTransferInput({
        fromLocationId: "a",
        toLocationId: "b",
        lines: [
          { variantId: "x", qty: 1 },
          { variant_id: "x", qty: "2" },
        ],
      }),
    ).toEqual({ ok: false, error: "duplicate_line" });
    expect(
      parseTransferInput({
        fromLocationId: "a",
        toLocationId: "b",
        reference: " R1 ",
        lines: [{ variantId: "x", qty: "3" }],
      }),
    ).toMatchObject({
      ok: true,
      input: { reference: "R1", lines: [{ variantId: "x", qty: 3 }] },
    });
  });

  it("reads a count scope", () => {
    expect(parseCountScope(undefined)).toEqual({ kind: "all" });
    expect(parseCountScope({ kind: "vendor", vendor: " Acme " })).toEqual({
      kind: "vendor",
      vendor: "Acme",
    });
    expect(parseCountScope({ kind: "vendor" })).toBeNull();
    expect(
      parseCountScope({ kind: "variants", variant_ids: ["a", "a", "b"] }),
    ).toEqual({ kind: "variants", variantIds: ["a", "b"] });
    expect(parseCountScope({ kind: "nope" })).toBeNull();
  });
});

describe("transfers", () => {
  it("numbers drafts, copies titles and checks references", async () => {
    seed("a", 10);
    seed("u", 5, { tracked: false });
    const t = await draft([{ variantId: "a", qty: 3 }]);
    expect(t).toMatchObject({
      number: "TR-0001",
      status: "draft",
      fromLocationName: "Main location",
      toLocationName: "Warehouse",
      units: 3,
      lines: [{ sku: "SKU-A", qty: 3, availableAtSource: 10 }],
    });
    expect((await draft([{ variantId: "a", qty: 1 }])).number).toBe("TR-0002");
    expect(
      await saveTransfer(deps, null, {
        fromLocationId: "default",
        toLocationId: "wh",
        lines: [{ variantId: "u", qty: 1 }],
      }),
    ).toEqual({ ok: false, error: "not_tracked" });
    expect(
      await saveTransfer(deps, null, {
        fromLocationId: "default",
        toLocationId: "nowhere",
        lines: [{ variantId: "a", qty: 1 }],
      }),
    ).toEqual({ ok: false, error: "bad_location" });
    expect(audits("transfer.created")).toHaveLength(2);
  });

  it("ships and receives with balanced books, in transit in between", async () => {
    seed("a", 10);
    seed("b", 4);
    const t = await draft([
      { variantId: "a", qty: 3 },
      { variantId: "b", qty: 4 },
    ]);
    const shipped = await moveTransfer(deps, t.id, "in_transit");
    expect(shipped).toMatchObject({
      ok: true,
      units: 7,
      transfer: { status: "in_transit" },
    });
    expect(onHand("a")).toBe(7);
    expect(onHand("b")).toBe(0);
    expect(onHand("a", "wh")).toBe(0);
    expect(await ledgerMismatches(d1)).toEqual([]);
    expect((await inTransitByLevel(d1)).get("a:wh")).toBe(3);
    const rows = await loadInventoryRows(d1, "en");
    expect(rows.find((r) => r.key === "a:wh")).toMatchObject({
      onHand: 0,
      incoming: 3,
    });

    const received = await moveTransfer(deps, t.id, "received");
    expect(received).toMatchObject({
      ok: true,
      units: 7,
      transfer: { status: "received" },
    });
    expect(onHand("a", "wh")).toBe(3);
    expect(onHand("b", "wh")).toBe(4);
    expect(await ledgerMismatches(d1)).toEqual([]);
    expect((await inTransitByLevel(d1)).size).toBe(0);

    const detail = (await getTransfer(d1, t.id))!;
    expect(detail.lines.map((l) => [l.qtyShipped, l.qtyReceived])).toEqual([
      [3, 3],
      [4, 4],
    ]);
    expect(detail.events.map((e) => e.kind)).toEqual(["received", "shipped"]);

    const history = await loadHistory(d1, "a", "wh");
    expect(history[0]).toMatchObject({
      reason: "transfer_in",
      refType: "transfer",
      refId: t.id,
      refLabel: "TR-0001",
    });
    const out = await loadHistory(d1, "a", "default");
    expect(out[0]).toMatchObject({ reason: "transfer_out", delta: -3 });

    const shippedAudit = audits("transfer.shipped");
    expect(shippedAudit).toHaveLength(1);
    expect(JSON.parse(shippedAudit[0].metadata)).toMatchObject({
      via: "admin",
      units: 7,
      lines: [
        { sku: "SKU-A", delta: -3, previousOnHand: 10, newOnHand: 7 },
        { sku: "SKU-B", delta: -4, previousOnHand: 4, newOnHand: 0 },
      ],
    });
    expect(audits("transfer.received")).toHaveLength(1);
  });

  it("refuses to ship more than is available, and nothing moves", async () => {
    seed("a", 10);
    seed("b", 5, { reserved: 3 });
    const t = await draft([
      { variantId: "a", qty: 3 },
      { variantId: "b", qty: 4 },
    ]);
    expect(await moveTransfer(deps, t.id, "in_transit")).toEqual({
      ok: false,
      error: "short",
      lines: ["SKU-B"],
    });
    expect(onHand("a")).toBe(10);
    expect((await getTransfer(d1, t.id))!.status).toBe("draft");
  });

  it("rolls the whole batch back if stock goes in the meantime", async () => {
    seed("a", 10);
    seed("b", 4);
    const t = await draft([
      { variantId: "a", qty: 3 },
      { variantId: "b", qty: 4 },
    ]);
    // Stock leaves between the check and the batch: the ledger row for b
    // is not written, the NOT NULL line count fails, nothing lands.
    const realBatch = d1.batch.bind(d1);
    let first = true;
    (d1 as { batch: typeof d1.batch }).batch = async (s) => {
      if (first && s.length > 5) {
        first = false;
        sqlite
          .prepare(
            `UPDATE shop_inventory_levels SET on_hand = 1 WHERE item_id = 'i-b'`,
          )
          .run();
        sqlite
          .prepare(
            `INSERT INTO shop_inventory_movements (id, variant_id, location_id, delta, reason, created_at) VALUES ('sale-b', 'b', 'default', -3, 'sale', ?)`,
          )
          .run(NOW);
      }
      return realBatch(s);
    };
    expect(await moveTransfer(deps, t.id, "in_transit")).toEqual({
      ok: false,
      error: "short",
    });
    expect(onHand("a")).toBe(10);
    expect(onHand("b")).toBe(1);
    expect((await getTransfer(d1, t.id))!.status).toBe("draft");
    expect(await ledgerMismatches(d1)).toEqual([]);
  });

  it("books a double submit once", async () => {
    seed("a", 10);
    const t = await draft([{ variantId: "a", qty: 3 }]);
    const [x, y] = await Promise.all([
      moveTransfer(deps, t.id, "in_transit"),
      moveTransfer(deps, t.id, "in_transit"),
    ]);
    expect([x.ok, y.ok].sort()).toEqual([false, true]);
    expect(onHand("a")).toBe(7);
    // Receive and cancel at once: only one lands.
    const [r, c] = await Promise.all([
      moveTransfer(deps, t.id, "received"),
      moveTransfer(deps, t.id, "cancelled"),
    ]);
    expect([r.ok, c.ok].filter(Boolean)).toHaveLength(1);
    expect(onHand("a") + onHand("a", "wh")).toBe(10);
    expect(await ledgerMismatches(d1)).toEqual([]);
  });

  it("cancels: a draft moves nothing; in transit puts stock back", async () => {
    seed("a", 10);
    const d = await draft([{ variantId: "a", qty: 2 }]);
    expect(await moveTransfer(deps, d.id, "cancelled")).toMatchObject({
      ok: true,
      units: 0,
      transfer: { status: "cancelled" },
    });
    expect(onHand("a")).toBe(10);
    const t = await draft([{ variantId: "a", qty: 4 }]);
    await moveTransfer(deps, t.id, "in_transit");
    expect(onHand("a")).toBe(6);
    const back = await moveTransfer(deps, t.id, "cancelled");
    expect(back).toMatchObject({ ok: true, units: 4 });
    expect(onHand("a")).toBe(10);
    expect(onHand("a", "wh")).toBe(0);
    expect(await ledgerMismatches(d1)).toEqual([]);
    expect(await moveTransfer(deps, t.id, "received")).toEqual({
      ok: false,
      error: "bad_transition",
    });
  });

  it("edits only drafts' lines, deletes only drafts", async () => {
    seed("a", 10);
    seed("b", 10);
    const t = await draft([{ variantId: "a", qty: 2 }]);
    const saved = await saveTransfer(deps, t.id, {
      fromLocationId: "default",
      toLocationId: "wh",
      notes: "Shelf 2",
      lines: [{ variantId: "b", qty: 5 }],
    });
    expect(saved).toMatchObject({
      ok: true,
      transfer: { notes: "Shelf 2", lines: [{ variantId: "b", qty: 5 }] },
    });
    await moveTransfer(deps, t.id, "in_transit");
    const later = await saveTransfer(deps, t.id, {
      fromLocationId: "default",
      toLocationId: "wh",
      reference: "Truck 7",
      lines: [{ variantId: "a", qty: 1 }],
    });
    expect(later).toMatchObject({
      ok: true,
      transfer: { reference: "Truck 7", lines: [{ variantId: "b", qty: 5 }] },
    });
    expect(await removeTransfer(deps, t.id)).toEqual({
      ok: false,
      error: "not_editable",
    });
    const d = await draft([{ variantId: "a", qty: 1 }]);
    expect(await removeTransfer(deps, d.id)).toEqual({ ok: true });
    expect(audits("transfer.deleted")).toHaveLength(1);
  });

  it("is read-only while Tonbab owns stock", async () => {
    seed("a", 10);
    const t = await draft([{ variantId: "a", qty: 2 }]);
    pairTonbab();
    expect(await moveTransfer(deps, t.id, "in_transit")).toEqual({
      ok: false,
      error: "managed",
    });
    expect(
      await saveTransfer(deps, null, {
        fromLocationId: "default",
        toLocationId: "wh",
        lines: [{ variantId: "a", qty: 1 }],
      }),
    ).toEqual({ ok: false, error: "managed" });
    expect(
      await startStockCount(deps, { locationId: "default", scope: {} }),
    ).toEqual({ ok: false, error: "managed" });
    expect(onHand("a")).toBe(10);
  });
});

describe("stock counts", () => {
  it("starts from a scope, records counts, applies the variance", async () => {
    seed("a", 10, { vendor: "Acme" });
    seed("b", 4, { vendor: "Acme" });
    seed("c", 7, { vendor: "Other" });
    seed("u", 3, { vendor: "Acme", tracked: false });
    const res = await startStockCount(deps, {
      locationId: "default",
      scope: { kind: "vendor", vendor: "Acme" },
    });
    if (!res.ok) throw new Error(res.error);
    const c = res.count;
    expect(c).toMatchObject({
      number: "SC-0001",
      status: "draft",
      lineCount: 2,
      countedCount: 0,
    });
    expect(c.lines.map((l) => [l.sku, l.expected])).toEqual([
      ["SKU-A", 10],
      ["SKU-B", 4],
    ]);
    const la = c.lines[0].id;
    const lb = c.lines[1].id;
    expect(await applyCount(deps, c.id)).toEqual({
      ok: false,
      error: "nothing_counted",
    });
    await saveCounts(deps, c.id, [{ lineId: la, counted: 8 }]);
    // A second person counts the other shelf; the first value stays.
    const saved = await saveCounts(deps, c.id, [{ lineId: lb, counted: 4 }]);
    expect(saved).toMatchObject({ ok: true, count: { countedCount: 2 } });
    expect(
      await saveCounts(deps, c.id, [{ lineId: "nope", counted: 1 }]),
    ).toEqual({ ok: false, error: "bad_line" });
    expect(await saveCounts(deps, c.id, [{ lineId: la, counted: -1 }])).toEqual(
      { ok: false, error: "bad_line" },
    );

    // A sale after counting started: apply sets to the counted number.
    sqlite
      .prepare(
        `UPDATE shop_inventory_levels SET on_hand = 9 WHERE item_id = 'i-a'`,
      )
      .run();
    sqlite
      .prepare(
        `INSERT INTO shop_inventory_movements (id, variant_id, location_id, delta, reason, created_at) VALUES ('sale-a', 'a', 'default', -1, 'sale', ?)`,
      )
      .run(NOW);

    const applied = await applyCount(deps, c.id);
    expect(applied).toMatchObject({
      ok: true,
      units: 1,
      changed: 1,
      count: { status: "applied" },
    });
    expect(onHand("a")).toBe(8);
    expect(onHand("b")).toBe(4);
    expect(onHand("c")).toBe(7);
    expect(await ledgerMismatches(d1)).toEqual([]);
    const after = (await getStockCount(d1, c.id))!;
    expect(
      after.lines.map((l) => [l.sku, l.expected, l.counted, l.appliedDelta]),
    ).toEqual([
      ["SKU-A", 9, 8, -1],
      ["SKU-B", 4, 4, 0],
    ]);
    const history = await loadHistory(d1, "a", "default");
    expect(history[0]).toMatchObject({
      reason: "count",
      delta: -1,
      refType: "stock_count",
      refId: c.id,
      refLabel: "SC-0001",
      actorName: "Admin One",
    });
    expect(JSON.parse(audits("stock_count.applied")[0].metadata)).toMatchObject(
      {
        changed: 1,
        lines: [{ sku: "SKU-A", delta: -1, previousOnHand: 9, newOnHand: 8 }],
      },
    );
    // Applied: no more edits, no second apply, can't delete.
    expect(await applyCount(deps, c.id)).toEqual({
      ok: false,
      error: "bad_transition",
    });
    expect(await saveCounts(deps, c.id, [{ lineId: la, counted: 1 }])).toEqual({
      ok: false,
      error: "not_editable",
    });
    expect(await removeCount(deps, c.id)).toEqual({
      ok: false,
      error: "not_editable",
    });
  });

  it("counts at another location, creating levels; leaves uncounted lines alone", async () => {
    seed("a", 10);
    seed("b", 5);
    const res = await startStockCount(deps, {
      locationId: "wh",
      scope: { kind: "all" },
    });
    if (!res.ok) throw new Error(res.error);
    expect(res.count.lines.map((l) => l.expected)).toEqual([0, 0]);
    await saveCounts(deps, res.count.id, [
      { lineId: res.count.lines[0].id, counted: 6 },
    ]);
    const applied = await applyCount(deps, res.count.id);
    expect(applied).toMatchObject({ ok: true, changed: 1, units: 6 });
    expect(onHand("a", "wh")).toBe(6);
    expect(onHand("a")).toBe(10);
    expect(onHand("b", "wh")).toBe(0);
    expect(await ledgerMismatches(d1)).toEqual([]);
  });

  it("books a double apply once; cancel and delete", async () => {
    seed("a", 10);
    const res = await startStockCount(deps, {
      locationId: "default",
      scope: { kind: "variants", variantIds: ["a"] },
    });
    if (!res.ok) throw new Error(res.error);
    await saveCounts(deps, res.count.id, [
      { lineId: res.count.lines[0].id, counted: 12 },
    ]);
    const [x, y] = await Promise.all([
      applyCount(deps, res.count.id),
      applyCount(deps, res.count.id),
    ]);
    expect([x.ok, y.ok].filter(Boolean)).toHaveLength(1);
    expect(onHand("a")).toBe(12);
    expect(await ledgerMismatches(d1)).toEqual([]);

    const other = await startStockCount(deps, {
      locationId: "default",
      scope: {},
    });
    if (!other.ok) throw new Error(other.error);
    expect(await cancelCount(deps, other.count.id)).toMatchObject({
      ok: true,
      count: { status: "cancelled" },
    });
    expect(await removeCount(deps, other.count.id)).toEqual({ ok: true });
    // created ×2, applied, cancelled, deleted.
    expect(audits("stock_count.")).toHaveLength(5);
  });

  it("refuses an empty scope and a bad location", async () => {
    seed("a", 1, { vendor: "Acme" });
    expect(
      await startStockCount(deps, {
        locationId: "default",
        scope: { kind: "vendor", vendor: "None" },
      }),
    ).toEqual({ ok: false, error: "empty_scope" });
    addLocation("off", "Closed shop", false);
    expect(
      await startStockCount(deps, { locationId: "off", scope: {} }),
    ).toEqual({ ok: false, error: "bad_location" });
  });
});

describe("Admin API", () => {
  const key = { id: "key-1", createdBy: "user-1" };
  const apiDeps = () => ({
    env: deps.env,
    content: deps.content,
    platform: undefined,
    apiKey: key,
  });

  it("creates, ships and receives a transfer by SKU", async () => {
    seed("a", 10);
    const t = await createTransferViaApi(d1, key, {
      from: "default",
      to: "wh",
      lines: [{ sku: "SKU-A", qty: 4 }],
    });
    expect(t).toMatchObject({
      number: "TR-0001",
      status: "draft",
      from: "default",
      to: "wh",
      lines: [{ sku: "SKU-A", qty: 4 }],
    });
    await expect(
      transitionTransferViaApi(apiDeps(), t.id, { to: "received" }),
    ).rejects.toMatchObject({ status: 409, code: "conflict" });
    await transitionTransferViaApi(apiDeps(), t.id, { to: "in_transit" });
    const done = await transitionTransferViaApi(apiDeps(), t.id, {
      to: "received",
    });
    expect(done).toMatchObject({ status: "received" });
    expect(onHand("a", "wh")).toBe(4);
    expect(
      (await listTransfersViaApi(d1, new URL("http://x/?status=received")))
        .data,
    ).toHaveLength(1);
    const meta = JSON.parse(audits("transfer.received")[0].metadata);
    expect(meta).toMatchObject({ via: "admin_api", apiKeyId: "key-1" });
    await expect(
      createTransferViaApi(d1, key, {
        from: "default",
        to: "wh",
        lines: [{ sku: "NOPE", qty: 1 }],
      }),
    ).rejects.toBeInstanceOf(AdminApiError);
  });

  it("runs a count: start, record by SKU, apply", async () => {
    seed("a", 10);
    seed("b", 3);
    const c = await createStockCountViaApi(d1, key, {
      location: "default",
      scope: { kind: "all" },
    });
    expect(c).toMatchObject({ number: "SC-0001", line_count: 2 });
    await recordStockCountViaApi(d1, key, c.id, {
      lines: [{ sku: "SKU-B", counted: 5 }],
    });
    const got = await getStockCountViaApi(d1, c.id);
    expect(got.lines.find((l) => l.sku === "SKU-B")).toMatchObject({
      counted: 5,
      on_hand: 3,
      variance: 2,
    });
    const applied = await applyStockCountViaApi(apiDeps(), c.id, {});
    expect(applied).toMatchObject({ status: "applied", changed_lines: 1 });
    expect(onHand("b")).toBe(5);
    expect(onHand("a")).toBe(10);
    pairTonbab();
    await expect(
      createStockCountViaApi(d1, key, { location: "default" }),
    ).rejects.toMatchObject({ status: 409, code: "conflict" });
  });
});
