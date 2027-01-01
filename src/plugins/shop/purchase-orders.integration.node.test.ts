import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import type { ContentProvider } from "$lib/server/content/types";
import { ledgerMismatches } from "./inventory-movements";
import {
  bahtToSatang,
  getPurchaseOrder,
  incomingByLevel,
  isThaiTaxId,
  parsePoInput,
  parseSupplierInput,
} from "./purchase-orders";
import {
  movePurchaseOrder,
  receiveStock,
  remainingLines,
  removePurchaseOrder,
  removeSupplier,
  saveCostMethod,
  savePurchaseOrder,
  saveSupplier,
  type ReceiveDeps,
} from "$lib/server/shop/purchasing-admin";
import {
  loadHistory,
  loadInventoryRows,
} from "$lib/server/shop/inventory-admin";
import {
  createPurchaseOrderViaApi,
  createSupplierViaApi,
  getPurchaseOrderViaApi,
  listPurchaseOrdersViaApi,
  listSuppliersViaApi,
  receivePurchaseOrderViaApi,
  transitionPurchaseOrderViaApi,
} from "$lib/server/admin-api/purchasing";
import { AdminApiError } from "$lib/server/admin-api/errors";

/**
 * #368 part 4: suppliers and purchase orders against real SQLite and
 * the real migrations. Receiving writes `po_receive` movements in one
 * batch with the line counts and the variant cost; the books balance;
 * every write is audited and refused while Tonbab owns stock.
 */

const NOW = "2026-12-01T10:00:00.000Z";
// A valid Thai tax ID (check digit 1).
const TAX_ID = "0105536092641";
let sqlite: Database.Database;
let d1: D1Database;
let deps: ReceiveDeps;

function seed(
  id: string,
  onHand: number,
  opts: { cost?: number | null; tracked?: boolean } = {},
) {
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO shop_products (id, slug, status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)`,
    )
    .run(`p-${id}`, `p-${id}`, NOW, NOW);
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
      `INSERT INTO shop_inventory_items (id, variant_id, tracked, cost_satang) VALUES (?, ?, ?, ?)`,
    )
    .run(`i-${id}`, id, opts.tracked === false ? 0 : 1, opts.cost ?? null);
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_levels (item_id, location_id, on_hand, reserved) VALUES (?, 'default', ?, 0)`,
    )
    .run(`i-${id}`, onHand);
  if (onHand) {
    sqlite
      .prepare(
        `INSERT INTO shop_inventory_movements (id, variant_id, location_id, delta, reason, created_at)
         VALUES (?, ?, 'default', ?, 'count', ?)`,
      )
      .run(`open-${id}`, id, onHand, NOW);
  }
}

function cost(id: string): number | null {
  return (
    sqlite
      .prepare(
        `SELECT cost_satang AS c FROM shop_inventory_items WHERE variant_id = ?`,
      )
      .get(id) as { c: number | null }
  ).c;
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

async function supplier(name = "Siam Glass Co.") {
  const res = await saveSupplier(deps, null, {
    name,
    taxId: TAX_ID,
    paymentTerms: "30 days",
  });
  if (!res.ok) throw new Error(res.error);
  return res.supplier;
}

async function orderedPo(
  lines: Array<{ variantId: string; qty: number; unitCost?: string }>,
) {
  const s = await supplier(`Supplier ${Math.random()}`);
  const res = await savePurchaseOrder(deps, null, {
    supplierId: s.id,
    lines,
  });
  if (!res.ok) throw new Error(res.error);
  const moved = await movePurchaseOrder(deps, res.order.id, "ordered");
  if (!moved.ok) throw new Error(moved.error);
  return moved.order;
}

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  sqlite
    .prepare(
      `INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES ('user-1', 'Admin One', 'a@example.test', 'admin', ?, ?)`,
    )
    .run(NOW, NOW);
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
  it("checks the Thai tax ID check digit", () => {
    expect(isThaiTaxId(TAX_ID)).toBe(true);
    expect(isThaiTaxId("0-1055-36092-64-1")).toBe(true);
    expect(isThaiTaxId("0105536092642")).toBe(false);
    expect(isThaiTaxId("12345")).toBe(false);
  });

  it("validates a supplier and defaults the branch to head office", () => {
    const ok = parseSupplierInput({ name: " Siam ", taxId: TAX_ID });
    expect(ok).toMatchObject({
      ok: true,
      input: { name: "Siam", taxId: TAX_ID, branch: "00000", active: true },
    });
    expect(parseSupplierInput({ name: "" })).toEqual({
      ok: false,
      error: "name_required",
    });
    expect(parseSupplierInput({ name: "X", taxId: "123" })).toEqual({
      ok: false,
      error: "bad_tax_id",
    });
    expect(parseSupplierInput({ name: "X", branch: "12" })).toEqual({
      ok: false,
      error: "bad_branch",
    });
    expect(parseSupplierInput({ name: "X", email: "nope" })).toEqual({
      ok: false,
      error: "bad_email",
    });
    expect(parseSupplierInput({ name: "X", branch: "00012" })).toMatchObject({
      ok: true,
      input: { branch: "00012", taxId: null },
    });
  });

  it("reads baht, lines and dates", () => {
    expect(bahtToSatang("1,250.50")).toBe(125050);
    expect(bahtToSatang("")).toBeNull();
    expect(bahtToSatang("12.345")).toBeUndefined();
    expect(bahtToSatang("-1")).toBeUndefined();
    expect(
      parsePoInput({
        expectedAt: "2027-01-15",
        lines: [
          { variantId: "a", qty: "5", unitCost: "120" },
          { variant_id: "b", qty: 2, unit_cost_satang: 999 },
          { variantId: "c", qty: 1 },
        ],
      }),
    ).toMatchObject({
      ok: true,
      input: {
        expectedAt: "2027-01-15",
        currency: "THB",
        lines: [
          { variantId: "a", qty: 5, unitCostSatang: 12000 },
          { variantId: "b", qty: 2, unitCostSatang: 999 },
          { variantId: "c", qty: 1, unitCostSatang: null },
        ],
      },
    });
    expect(parsePoInput({ lines: [{ variantId: "a", qty: 0 }] })).toEqual({
      ok: false,
      error: "bad_line",
    });
    expect(
      parsePoInput({
        lines: [
          { variantId: "a", qty: 1 },
          { variantId: "a", qty: 2 },
        ],
      }),
    ).toEqual({ ok: false, error: "duplicate_line" });
    expect(parsePoInput({ expectedAt: "tomorrow" })).toEqual({
      ok: false,
      error: "bad_date",
    });
  });
});

describe("suppliers", () => {
  it("creates, renames, refuses duplicates and audits", async () => {
    const s = await supplier();
    expect(s).toMatchObject({
      name: "Siam Glass Co.",
      taxId: TAX_ID,
      branch: "00000",
      paymentTerms: "30 days",
    });
    expect(await saveSupplier(deps, null, { name: "siam glass co." })).toEqual({
      ok: false,
      error: "name_taken",
    });
    const upd = await saveSupplier(deps, s.id, {
      name: "Siam Glass",
      branch: "00002",
      taxId: TAX_ID,
    });
    expect(upd).toMatchObject({ ok: true, supplier: { branch: "00002" } });
    expect(audits("supplier.").map((a) => a.action)).toEqual([
      "supplier.created",
      "supplier.updated",
    ]);
  });

  it("deletes only a supplier no order names", async () => {
    const s = await supplier();
    seed("a", 0);
    await savePurchaseOrder(deps, null, {
      supplierId: s.id,
      lines: [{ variantId: "a", qty: 1 }],
    });
    expect(await removeSupplier(deps, s.id)).toEqual({
      ok: false,
      error: "in_use",
    });
    const t = await supplier("Unused");
    expect(await removeSupplier(deps, t.id)).toEqual({ ok: true });
    expect(audits("supplier.deleted")).toHaveLength(1);
  });
});

describe("purchase orders", () => {
  it("creates a numbered draft with title and SKU copies", async () => {
    seed("a", 3);
    seed("b", 0);
    const s = await supplier();
    const res = await savePurchaseOrder(deps, null, {
      supplierId: s.id,
      expectedAt: "2027-01-20",
      lines: [
        { variantId: "a", qty: 10, unitCost: "50" },
        { variantId: "b", qty: 4, unitCost: "" },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.order).toMatchObject({
      number: "PO-0001",
      status: "draft",
      supplierName: "Siam Glass Co.",
      locationId: "default",
      unitsOrdered: 14,
      totalSatang: 50000,
    });
    expect(res.order.lines.map((l) => [l.sku, l.title])).toEqual([
      ["SKU-A", "Product a"],
      ["SKU-B", "Product b"],
    ]);
    const second = await savePurchaseOrder(deps, null, {
      lines: [{ variantId: "a", qty: 1 }],
    });
    expect(second).toMatchObject({ ok: true, order: { number: "PO-0002" } });
    expect(audits("purchase_order.created")).toHaveLength(2);
  });

  it("refuses unknown and untracked variants, bad supplier and location", async () => {
    seed("a", 0);
    seed("u", 0, { tracked: false });
    expect(
      await savePurchaseOrder(deps, null, {
        lines: [{ variantId: "nope", qty: 1 }],
      }),
    ).toEqual({ ok: false, error: "unknown_variant" });
    expect(
      await savePurchaseOrder(deps, null, {
        lines: [{ variantId: "u", qty: 1 }],
      }),
    ).toEqual({ ok: false, error: "not_tracked" });
    expect(
      await savePurchaseOrder(deps, null, {
        supplierId: "sup_x",
        lines: [{ variantId: "a", qty: 1 }],
      }),
    ).toEqual({ ok: false, error: "bad_supplier" });
    expect(
      await savePurchaseOrder(deps, null, {
        locationId: "nowhere",
        lines: [{ variantId: "a", qty: 1 }],
      }),
    ).toEqual({ ok: false, error: "bad_location" });
  });

  it("needs lines and a supplier to be ordered; only drafts change lines", async () => {
    seed("a", 0);
    const draft = await savePurchaseOrder(deps, null, { lines: [] });
    if (!draft.ok) throw new Error(draft.error);
    expect(await movePurchaseOrder(deps, draft.order.id, "ordered")).toEqual({
      ok: false,
      error: "no_lines",
    });
    await savePurchaseOrder(deps, draft.order.id, {
      lines: [{ variantId: "a", qty: 2 }],
    });
    expect(await movePurchaseOrder(deps, draft.order.id, "ordered")).toEqual({
      ok: false,
      error: "supplier_required",
    });
    const s = await supplier();
    await savePurchaseOrder(deps, draft.order.id, {
      supplierId: s.id,
      lines: [{ variantId: "a", qty: 2 }],
    });
    const ordered = await movePurchaseOrder(deps, draft.order.id, "ordered");
    expect(ordered).toMatchObject({ ok: true, order: { status: "ordered" } });
    // An open order keeps its lines; only the header changes.
    const edit = await savePurchaseOrder(deps, draft.order.id, {
      notes: "Call before delivery",
      lines: [{ variantId: "a", qty: 99 }],
    });
    expect(edit).toMatchObject({
      ok: true,
      order: { notes: "Call before delivery", unitsOrdered: 2 },
    });
    expect(await removePurchaseOrder(deps, draft.order.id)).toEqual({
      ok: false,
      error: "not_editable",
    });
  });

  it("feeds Incoming on the inventory page until received", async () => {
    seed("a", 1);
    const po = await orderedPo([{ variantId: "a", qty: 6 }]);
    expect((await incomingByLevel(d1)).get("a:default")).toBe(6);
    const rows = await loadInventoryRows(d1, "en");
    expect(rows.find((r) => r.variantId === "a")?.incoming).toBe(6);
    await receiveStock(deps, po.id, [{ lineId: po.lines[0].id, qty: 2 }]);
    expect((await incomingByLevel(d1)).get("a:default")).toBe(4);
    await movePurchaseOrder(deps, po.id, "closed");
    expect((await incomingByLevel(d1)).get("a:default")).toBeUndefined();
  });

  it("receives in parts: po_receive movements, status, history link, audit", async () => {
    seed("a", 2);
    seed("b", 0);
    const po = await orderedPo([
      { variantId: "a", qty: 10, unitCost: "40" },
      { variantId: "b", qty: 3, unitCost: "15" },
    ]);
    const [la, lb] = po.lines;
    const first = await receiveStock(deps, po.id, [
      { lineId: la.id, qty: 4 },
      { lineId: lb.id, qty: 0 },
    ]);
    expect(first).toMatchObject({
      ok: true,
      units: 4,
      order: { status: "partial", unitsReceived: 4 },
    });
    expect(onHand("a")).toBe(6);
    const rest = await receiveStock(
      deps,
      po.id,
      remainingLines((await getPurchaseOrder(d1, po.id))!),
      "Second box",
    );
    expect(rest).toMatchObject({
      ok: true,
      units: 9,
      order: { status: "received", unitsReceived: 13 },
    });
    expect(onHand("a")).toBe(12);
    expect(onHand("b")).toBe(3);
    expect(await ledgerMismatches(d1)).toEqual([]);
    const hist = await loadHistory(d1, "a");
    expect(hist[0]).toMatchObject({
      reason: "po_receive",
      refType: "purchase_order",
      refId: po.id,
      refLabel: po.number,
      delta: 6,
      balance: 12,
      actorName: "Admin One",
    });
    const detail = (await getPurchaseOrder(d1, po.id))!;
    expect(detail.receipts.map((r) => [r.seq, r.units, r.note])).toEqual([
      [2, 9, "Second box"],
      [1, 4, null],
    ]);
    expect(detail.receivedAt).not.toBeNull();
    const a = audits("purchase_order.received");
    expect(a).toHaveLength(2);
    expect(JSON.parse(a[0].metadata)).toMatchObject({
      via: "admin",
      units: 4,
      lines: [{ variantId: "a", qty: 4, previousOnHand: 2, newOnHand: 6 }],
    });
  });

  it("refuses over-receiving, nothing to receive and receiving a draft", async () => {
    seed("a", 0);
    const po = await orderedPo([{ variantId: "a", qty: 2 }]);
    const line = po.lines[0].id;
    expect(await receiveStock(deps, po.id, [{ lineId: line, qty: 3 }])).toEqual(
      { ok: false, error: "over_receive" },
    );
    expect(await receiveStock(deps, po.id, [{ lineId: line, qty: 0 }])).toEqual(
      { ok: false, error: "nothing_to_receive" },
    );
    const draft = await savePurchaseOrder(deps, null, {
      lines: [{ variantId: "a", qty: 1 }],
    });
    if (!draft.ok) throw new Error(draft.error);
    expect(
      await receiveStock(deps, draft.order.id, [
        { lineId: draft.order.lines[0].id, qty: 1 },
      ]),
    ).toEqual({ ok: false, error: "bad_transition" });
    expect(onHand("a")).toBe(0);
    expect(await ledgerMismatches(d1)).toEqual([]);
  });

  it("books two identical receives saved at once only once", async () => {
    seed("a", 0);
    const po = await orderedPo([{ variantId: "a", qty: 5 }]);
    const lines = [{ lineId: po.lines[0].id, qty: 5 }];
    const results = await Promise.all([
      receiveStock(deps, po.id, lines),
      receiveStock(deps, po.id, lines),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ ok: false });
    expect(onHand("a")).toBe(5);
    expect(await ledgerMismatches(d1)).toEqual([]);
  });

  it("updates variant cost as a moving average by default, or last cost", async () => {
    seed("a", 10, { cost: 1000 });
    seed("b", 0, { cost: null });
    seed("c", 4, { cost: 1000 });
    const po = await orderedPo([
      { variantId: "a", qty: 10, unitCost: "20" },
      { variantId: "b", qty: 2, unitCost: "7.5" },
    ]);
    await receiveStock(deps, po.id, remainingLines(po));
    // (10 × ฿10 + 10 × ฿20) / 20 = ฿15
    expect(cost("a")).toBe(1500);
    // No cost before: the unit cost.
    expect(cost("b")).toBe(750);

    expect(await saveCostMethod(deps, "last")).toEqual({
      ok: true,
      method: "last",
    });
    expect(await saveCostMethod(deps, "fifo")).toEqual({
      ok: false,
      error: "bad_method",
    });
    const po2 = await orderedPo([{ variantId: "c", qty: 1, unitCost: "30" }]);
    await receiveStock(deps, po2.id, remainingLines(po2));
    expect(cost("c")).toBe(3000);
    expect(audits("settings.cost_method")).toHaveLength(1);
  });

  it("leaves cost alone for a line without a cost", async () => {
    seed("a", 1, { cost: 1234 });
    const po = await orderedPo([{ variantId: "a", qty: 1 }]);
    await receiveStock(deps, po.id, remainingLines(po));
    expect(cost("a")).toBe(1234);
  });

  it("cancels only before anything is received; deletes only drafts", async () => {
    seed("a", 0);
    const po = await orderedPo([{ variantId: "a", qty: 2 }]);
    await receiveStock(deps, po.id, [{ lineId: po.lines[0].id, qty: 1 }]);
    expect(await movePurchaseOrder(deps, po.id, "cancelled")).toEqual({
      ok: false,
      error: "bad_transition",
    });
    expect(await movePurchaseOrder(deps, po.id, "closed")).toMatchObject({
      ok: true,
      order: { status: "closed" },
    });
    const draft = await savePurchaseOrder(deps, null, {
      lines: [{ variantId: "a", qty: 1 }],
    });
    if (!draft.ok) throw new Error(draft.error);
    expect(await removePurchaseOrder(deps, draft.order.id)).toEqual({
      ok: true,
    });
    expect(await getPurchaseOrder(d1, draft.order.id)).toBeNull();
    expect(audits("purchase_order.").map((a) => a.action)).toContain(
      "purchase_order.deleted",
    );
  });

  it("receives at the order's location, not the default", async () => {
    seed("a", 0);
    sqlite
      .prepare(
        `INSERT INTO shop_locations (id, name, is_default, fulfils_online, active, position, created_at, updated_at)
         VALUES ('wh', 'Warehouse', 0, 1, 1, 1, ?, ?)`,
      )
      .run(NOW, NOW);
    const s = await supplier();
    const res = await savePurchaseOrder(deps, null, {
      supplierId: s.id,
      locationId: "wh",
      lines: [{ variantId: "a", qty: 7 }],
    });
    if (!res.ok) throw new Error(res.error);
    await movePurchaseOrder(deps, res.order.id, "ordered");
    await receiveStock(deps, res.order.id, remainingLines(res.order));
    expect(onHand("a", "wh")).toBe(7);
    expect(onHand("a", "default")).toBe(0);
    expect(await ledgerMismatches(d1)).toEqual([]);
  });

  it("is read-only while Tonbab owns stock", async () => {
    seed("a", 0);
    const po = await orderedPo([{ variantId: "a", qty: 1 }]);
    pairTonbab();
    expect(await saveSupplier(deps, null, { name: "New" })).toEqual({
      ok: false,
      error: "managed",
    });
    expect(
      await savePurchaseOrder(deps, null, {
        lines: [{ variantId: "a", qty: 1 }],
      }),
    ).toEqual({ ok: false, error: "managed" });
    expect(await receiveStock(deps, po.id, remainingLines(po))).toEqual({
      ok: false,
      error: "managed",
    });
    expect(await movePurchaseOrder(deps, po.id, "closed")).toEqual({
      ok: false,
      error: "managed",
    });
    expect(onHand("a")).toBe(0);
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

  it("creates a supplier and an order, orders it and receives by SKU", async () => {
    seed("a", 0);
    const s = await createSupplierViaApi(d1, key, {
      name: "API Supplier",
      tax_id: TAX_ID,
      branch: "00001",
    });
    expect(s).toMatchObject({ name: "API Supplier", branch: "00001" });
    expect((await listSuppliersViaApi(d1)).data).toHaveLength(1);
    const po = await createPurchaseOrderViaApi(d1, key, {
      supplier_id: s.id,
      lines: [{ sku: "SKU-A", qty: 5, unit_cost_satang: 2500 }],
    });
    expect(po).toMatchObject({
      number: "PO-0001",
      status: "draft",
      lines: [{ sku: "SKU-A", qty_ordered: 5, unit_cost_satang: 2500 }],
    });
    await transitionPurchaseOrderViaApi(d1, key, po.id, { to: "ordered" });
    const rec = await receivePurchaseOrderViaApi(apiDeps(), po.id, {
      lines: [{ sku: "SKU-A", qty: 2 }],
    });
    expect(rec).toMatchObject({
      status: "partial",
      received_units: 2,
      lines: [{ qty_received: 2 }],
    });
    const all = await receivePurchaseOrderViaApi(apiDeps(), po.id, {
      all: true,
    });
    expect(all).toMatchObject({ status: "received", received_units: 3 });
    expect(onHand("a")).toBe(5);
    const listed = await listPurchaseOrdersViaApi(
      d1,
      new URL("https://x/api?status=received"),
    );
    expect(listed.data.map((p) => p.number)).toEqual(["PO-0001"]);
    const one = await getPurchaseOrderViaApi(d1, po.id);
    expect(one.receipts).toHaveLength(2);
    const meta = JSON.parse(audits("purchase_order.received")[0].metadata);
    expect(meta).toMatchObject({ via: "admin_api", apiKeyId: "key-1" });
  });

  it("maps errors to status codes", async () => {
    seed("a", 0);
    await expect(
      createPurchaseOrderViaApi(d1, key, {
        lines: [{ sku: "NOPE", qty: 1 }],
      }),
    ).rejects.toMatchObject({ status: 400, code: "invalid_request" });
    await expect(getPurchaseOrderViaApi(d1, "po_x")).rejects.toBeInstanceOf(
      AdminApiError,
    );
    const po = await createPurchaseOrderViaApi(d1, key, {
      lines: [{ variant_id: "a", qty: 1 }],
    });
    await expect(
      transitionPurchaseOrderViaApi(d1, key, po.id, { to: "ordered" }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      receivePurchaseOrderViaApi(apiDeps(), po.id, { all: true }),
    ).rejects.toMatchObject({ status: 409 });
    pairTonbab();
    await expect(
      createSupplierViaApi(d1, key, { name: "Locked" }),
    ).rejects.toMatchObject({ status: 409, code: "conflict" });
  });
});
