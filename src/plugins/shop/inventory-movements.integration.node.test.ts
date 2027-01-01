import Database from "better-sqlite3";
import * as fc from "fast-check";
import { readFileSync, readdirSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { setOnHand } from "$lib/server/admin-api/catalog";
import {
  applyMovement,
  ledgerMismatches,
  type MovementInput,
} from "./inventory-movements";
import {
  commitVariantSale,
  deductVariantOnHand,
  releaseVariant,
  reserveVariant,
  restoreVariantOnHand,
} from "./inventory";
import {
  commitVariantSaleWithComponents,
  reserveVariantWithComponents,
  setBundleComponents,
} from "./bundles";
import { ShopService } from "./service";

/**
 * #368 part 1: the stock movements ledger, against REAL SQLite with the
 * REAL migrations. The property that matters:
 *
 *   for every (variant, location): on_hand = SUM(movements.delta)
 *
 * Every path that changes on_hand is exercised here and the books are
 * checked after each one.
 */

const MIGRATIONS_DIR = new URL("../../../drizzle", import.meta.url).pathname;
const NOW = "2026-12-01T10:00:00.000Z";

let sqlite: Database.Database;
let d1: D1Database;

function seedProduct(id: string, opts: { isBundle?: boolean } = {}) {
  sqlite
    .prepare(
      `INSERT INTO shop_products (id, slug, status, is_bundle, created_at, updated_at)
       VALUES (?, ?, 'active', ?, ?, ?)`,
    )
    .run(`prod-${id}`, `prod-${id}`, opts.isBundle ? 1 : 0, NOW, NOW);
  sqlite
    .prepare(
      `INSERT INTO shop_product_variants (id, product_id, sku, status, title_cached, price_satang)
       VALUES (?, ?, ?, 'active', 'Default', 25000)`,
    )
    .run(id, `prod-${id}`, `SKU-${id}`.toUpperCase());
}

/** A variant with a level at 0; stock arrives through the ledger. */
function seedVariant(id: string) {
  seedProduct(id);
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_items (id, variant_id, tracked) VALUES (?, ?, 1)`,
    )
    .run(`inv-${id}`, id);
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_levels (item_id, location_id, on_hand, reserved)
       VALUES (?, 'default', 0, 0)`,
    )
    .run(`inv-${id}`);
}

function level(id: string) {
  return sqlite
    .prepare(
      `SELECT on_hand AS onHand, reserved FROM shop_inventory_levels WHERE item_id = ?`,
    )
    .get(`inv-${id}`) as { onHand: number; reserved: number };
}

function movements(id: string) {
  return sqlite
    .prepare(
      `SELECT delta, reason, ref_type AS refType, ref_id AS refId, note, actor_id AS actorId
       FROM shop_inventory_movements WHERE variant_id = ? ORDER BY rowid`,
    )
    .all(id) as Array<{
    delta: number;
    reason: string;
    refType: string | null;
    refId: string | null;
    note: string | null;
    actorId: string | null;
  }>;
}

async function expectBalanced() {
  expect(await ledgerMismatches(d1)).toEqual([]);
}

async function receive(id: string, qty: number) {
  await applyMovement(d1, {
    variantId: id,
    reason: "adjust_received",
    change: { delta: qty },
  });
}

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
});

describe("0076 backfill", () => {
  it("writes one opening count per level with stock, so history starts balanced", () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const run = (file: string) => {
      const sql = readFileSync(`${MIGRATIONS_DIR}/${file}`, "utf8");
      for (const stmt of sql.split("--> statement-breakpoint")) {
        if (stmt.trim()) db.exec(stmt);
      }
    };
    const target = files.find((f) => f.startsWith("0076_"))!;
    expect(target).toBeDefined();
    for (const f of files.filter((f) => f < target)) run(f);

    // Stock that existed before the ledger.
    const seed = (id: string, onHand: number, location = "default") => {
      db.prepare(
        `INSERT OR IGNORE INTO shop_products (id, slug, status, created_at, updated_at)
         VALUES (?, ?, 'active', ?, ?)`,
      ).run(`p-${id}`, `p-${id}`, NOW, NOW);
      db.prepare(
        `INSERT OR IGNORE INTO shop_product_variants (id, product_id, status, title_cached, price_satang)
         VALUES (?, ?, 'active', 'Default', 100)`,
      ).run(id, `p-${id}`);
      db.prepare(
        `INSERT OR IGNORE INTO shop_inventory_items (id, variant_id) VALUES (?, ?)`,
      ).run(`i-${id}`, id);
      db.prepare(
        `INSERT INTO shop_inventory_levels (item_id, location_id, on_hand, reserved)
         VALUES (?, ?, ?, 1)`,
      ).run(`i-${id}`, location, onHand);
    };
    seed("a", 12);
    seed("b", 0);
    seed("c", 3);
    seed("c", 4, "annex");

    run(target);
    // Re-running the backfill statement is harmless (fixed ids).
    const backfill = readFileSync(`${MIGRATIONS_DIR}/${target}`, "utf8")
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .find((s) => s.includes("INSERT OR IGNORE"))!;
    db.exec(backfill);

    const rows = db
      .prepare(
        `SELECT variant_id AS v, location_id AS loc, delta, reason
         FROM shop_inventory_movements ORDER BY v, loc`,
      )
      .all();
    expect(rows).toEqual([
      { v: "a", loc: "default", delta: 12, reason: "count" },
      { v: "c", loc: "annex", delta: 4, reason: "count" },
      { v: "c", loc: "default", delta: 3, reason: "count" },
    ]);
    // Later migrations still apply on top.
    for (const f of files.filter((f) => f > target)) run(f);
  });
});

describe("applyMovement", () => {
  it("adds a delta and records reason, ref, note and actor in one row", async () => {
    seedVariant("v1");
    const r = await applyMovement(d1, {
      variantId: "v1",
      reason: "adjust_received",
      change: { delta: 10 },
      refType: "purchase_order",
      refId: "po-1",
      note: "Box of ten",
      actorId: "user-1",
    });
    expect(r).toMatchObject({
      applied: true,
      delta: 10,
      previousOnHand: 0,
      onHand: 10,
    });
    expect(r.movementId).toBeTruthy();
    expect(movements("v1")).toEqual([
      {
        delta: 10,
        reason: "adjust_received",
        refType: "purchase_order",
        refId: "po-1",
        note: "Box of ten",
        actorId: "user-1",
      },
    ]);
    await expectBalanced();
  });

  it("rejects going below zero by default and writes nothing", async () => {
    seedVariant("v1");
    await receive("v1", 2);
    const r = await applyMovement(d1, {
      variantId: "v1",
      reason: "adjust_damaged",
      change: { delta: -3 },
    });
    expect(r).toMatchObject({ applied: false, reason: "below_zero", delta: 0 });
    expect(level("v1").onHand).toBe(2);
    expect(movements("v1")).toHaveLength(1);
    await expectBalanced();
  });

  it("clamps at zero and records only what was taken", async () => {
    seedVariant("v1");
    await receive("v1", 2);
    const r = await applyMovement(d1, {
      variantId: "v1",
      reason: "sale",
      change: { delta: -5 },
      floor: "clamp",
    });
    expect(r).toMatchObject({ applied: true, delta: -2, onHand: 0 });
    expect(movements("v1").map((m) => m.delta)).toEqual([2, -2]);
    await expectBalanced();
  });

  it("set records the difference; setting the same number writes no row", async () => {
    seedVariant("v1");
    await receive("v1", 7);
    const r = await applyMovement(d1, {
      variantId: "v1",
      reason: "count",
      change: { set: 4 },
    });
    expect(r).toMatchObject({ applied: true, delta: -3, onHand: 4 });
    const same = await applyMovement(d1, {
      variantId: "v1",
      reason: "count",
      change: { set: 4 },
    });
    expect(same).toMatchObject({ applied: true, delta: 0, movementId: null });
    expect(movements("v1").map((m) => m.delta)).toEqual([7, -3]);
    await expectBalanced();
  });

  it("ignores a stale observed_at and stamps a newer one", async () => {
    seedVariant("v1");
    const input = (set: number, observedAt: string): MovementInput => ({
      variantId: "v1",
      reason: "sync",
      change: { set },
      observedAt,
    });
    expect(
      await applyMovement(d1, input(9, "2026-12-01T10:00:00.000Z")),
    ).toMatchObject({ applied: true, onHand: 9 });
    expect(
      await applyMovement(d1, input(1, "2026-12-01T09:00:00.000Z")),
    ).toMatchObject({ applied: false, reason: "stale_observed_at", onHand: 9 });
    expect(
      await applyMovement(d1, input(5, "2026-12-01T11:00:00.000Z")),
    ).toMatchObject({ applied: true, onHand: 5 });
    expect(movements("v1").map((m) => m.delta)).toEqual([9, -4]);
    await expectBalanced();
  });

  it("reports a missing level, and creates it when asked", async () => {
    seedProduct("v1");
    sqlite
      .prepare(
        `INSERT INTO shop_inventory_items (id, variant_id, tracked) VALUES ('inv-v1', 'v1', 1)`,
      )
      .run();
    expect(
      await applyMovement(d1, {
        variantId: "v1",
        reason: "po_receive",
        change: { delta: 3 },
      }),
    ).toMatchObject({ applied: false, reason: "no_level" });
    expect(
      await applyMovement(d1, {
        variantId: "v1",
        locationId: "annex",
        reason: "po_receive",
        change: { delta: 3 },
        ensureLevel: true,
      }),
    ).toMatchObject({ applied: true, onHand: 3 });
    await expectBalanced();
  });

  it("refuses an unknown reason or a fractional amount", async () => {
    seedVariant("v1");
    await expect(
      applyMovement(d1, {
        variantId: "v1",
        reason: "gift" as never,
        change: { delta: 1 },
      }),
    ).rejects.toThrow(/unknown reason/);
    await expect(
      applyMovement(d1, {
        variantId: "v1",
        reason: "count",
        change: { delta: 1.5 },
      }),
    ).rejects.toThrow(/integer/);
    expect(movements("v1")).toEqual([]);
  });

  it("keeps the books under concurrent clamped sales of the last units", async () => {
    seedVariant("v1");
    await receive("v1", 5);
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        applyMovement(d1, {
          variantId: "v1",
          reason: "pos_sale",
          change: { delta: -1 },
          floor: "clamp",
          refId: `o-${i}`,
        }),
      ),
    );
    expect(level("v1").onHand).toBe(0);
    expect(movements("v1").filter((m) => m.reason === "pos_sale")).toHaveLength(
      5,
    );
    await expectBalanced();
  });
});

describe("every existing on_hand path writes the ledger", () => {
  it("reserve/release never move stock; commit writes a sale linked to the order", async () => {
    seedVariant("v1");
    await receive("v1", 10);
    expect((await reserveVariant(d1, "v1", 3)).ok).toBe(true);
    await releaseVariant(d1, "v1", 1);
    expect(movements("v1")).toHaveLength(1);
    const after = await commitVariantSale(d1, "v1", 2, {
      refType: "order",
      refId: "ord-1",
    });
    expect(after).toEqual({ onHand: 8, reserved: 0 });
    expect(movements("v1").at(-1)).toMatchObject({
      delta: -2,
      reason: "sale",
      refType: "order",
      refId: "ord-1",
    });
    await expectBalanced();
  });

  it("commit still clamps both counters and keeps the books", async () => {
    seedVariant("v1");
    await receive("v1", 1);
    const after = await commitVariantSale(d1, "v1", 3);
    expect(after).toEqual({ onHand: 0, reserved: 0 });
    expect(movements("v1").at(-1)?.delta).toBe(-1);
    await expectBalanced();
  });

  it("POS deduct and restore write pos_sale and return rows", async () => {
    seedVariant("v1");
    await receive("v1", 4);
    const d = await deductVariantOnHand(d1, "v1", 6, {
      reason: "pos_sale",
      refType: "order",
      refId: "pos-1",
    });
    expect(d).toMatchObject({ onHand: 0, shortBy: 2 });
    await restoreVariantOnHand(d1, "v1", 6, {
      refType: "order",
      refId: "pos-1",
    });
    expect(level("v1").onHand).toBe(6);
    expect(movements("v1").map((m) => [m.delta, m.reason])).toEqual([
      [4, "adjust_received"],
      [-4, "pos_sale"],
      [6, "return"],
    ]);
    await expectBalanced();
  });

  it("missing inventory still throws for commit/deduct/restore", async () => {
    seedProduct("ghost");
    await expect(commitVariantSale(d1, "ghost", 1)).rejects.toThrow(
      /No inventory item/,
    );
    await expect(deductVariantOnHand(d1, "ghost", 1)).rejects.toThrow(
      /No inventory item/,
    );
    await expect(restoreVariantOnHand(d1, "ghost", 1)).rejects.toThrow(
      /No inventory item/,
    );
  });

  it("a bundle sale writes one sale row per component", async () => {
    seedVariant("soap");
    seedVariant("candle");
    seedProduct("gift", { isBundle: true });
    await receive("soap", 10);
    await receive("candle", 10);
    await setBundleComponents(d1, "gift", [
      { componentVariantId: "soap", quantity: 2 },
      { componentVariantId: "candle", quantity: 1 },
    ]);
    expect((await reserveVariantWithComponents(d1, "gift", 2)).ok).toBe(true);
    await commitVariantSaleWithComponents(d1, "gift", 2, {
      refType: "order",
      refId: "ord-b",
    });
    expect(movements("soap").at(-1)).toMatchObject({
      delta: -4,
      reason: "sale",
      refId: "ord-b",
      note: "Bundle gift",
    });
    expect(movements("candle").at(-1)).toMatchObject({ delta: -2 });
    await expectBalanced();
  });

  it("product create, add variant and admin adjust all balance", async () => {
    const svc = new ShopService(d1);
    const productId = await svc.createProduct({
      status: "active",
      localizations: { en: { title: "Ledger Tee" } },
      options: [
        {
          id: "opt_size",
          name: "Size",
          position: 1,
          values: [
            { id: "val_s", value: "S" },
            { id: "val_m", value: "M" },
          ],
        },
      ],
      variants: [
        {
          sku: "TEE-S",
          priceSatang: 30000,
          initialOnHand: 6,
          optionValueIds: ["val_s"],
        },
      ],
    });
    const m = await svc.addVariant(productId, {
      optionValueIds: ["val_m"],
      priceSatang: 30000,
      initialOnHand: 4,
    });
    const p = await svc.getProduct(productId);
    const s = p!.variants.find((v) => v.sku === "TEE-S")!;
    expect(movements(s.id)).toMatchObject([
      { delta: 6, reason: "adjust_received", note: "Initial stock" },
    ]);
    expect(movements(m)).toMatchObject([{ delta: 4 }]);

    const adj = await svc.adjustInventory(s.id, -2, {
      reason: "adjust_damaged",
      actorId: "user-9",
    });
    expect(adj.onHand).toBe(4);
    await expect(svc.adjustInventory(s.id, -99)).rejects.toThrow(/below zero/);
    expect(movements(s.id).at(-1)).toMatchObject({
      delta: -2,
      reason: "adjust_damaged",
      actorId: "user-9",
    });
    await expectBalanced();
  });

  it("Admin API set (the Tonbab sync path) writes sync rows and respects observed_at", async () => {
    seedVariant("v1");
    const first = await setOnHand(
      d1,
      { sku: "SKU-V1", onHand: 20, observedAt: "2026-12-01T10:00:00.000Z" },
      { reason: "sync", refType: "connector", refId: "conn-1" },
    );
    expect(first).toMatchObject({ applied: true, on_hand: 20 });
    const stale = await setOnHand(d1, {
      sku: "SKU-V1",
      onHand: 1,
      observedAt: "2026-12-01T09:00:00.000Z",
    });
    expect(stale).toMatchObject({
      applied: false,
      reason: "stale_observed_at",
      on_hand: 20,
    });
    await setOnHand(d1, { sku: "SKU-V1", onHand: 18, observedAt: null });
    expect(movements("v1").map((m) => [m.delta, m.reason, m.refId])).toEqual([
      [20, "sync", "conn-1"],
      [-2, "sync", null],
    ]);
    await expectBalanced();
  });
});

describe("invariant under random operation sequences", () => {
  it("on_hand always equals the sum of movements", async () => {
    type Op =
      | { k: "adjust"; n: number }
      | { k: "set"; n: number }
      | { k: "reserve"; n: number }
      | { k: "release"; n: number }
      | { k: "commit"; n: number }
      | { k: "deduct"; n: number }
      | { k: "restore"; n: number };
    const op = fc.oneof(
      fc.record({
        k: fc.constant("adjust" as const),
        n: fc.integer({ min: -8, max: 8 }),
      }),
      fc.record({
        k: fc.constant("set" as const),
        n: fc.integer({ min: 0, max: 15 }),
      }),
      fc.record({
        k: fc.constant("reserve" as const),
        n: fc.integer({ min: 1, max: 4 }),
      }),
      fc.record({
        k: fc.constant("release" as const),
        n: fc.integer({ min: 1, max: 4 }),
      }),
      fc.record({
        k: fc.constant("commit" as const),
        n: fc.integer({ min: 1, max: 4 }),
      }),
      fc.record({
        k: fc.constant("deduct" as const),
        n: fc.integer({ min: 1, max: 4 }),
      }),
      fc.record({
        k: fc.constant("restore" as const),
        n: fc.integer({ min: 1, max: 4 }),
      }),
    );
    seedVariant("v");
    await fc.assert(
      fc.asyncProperty(fc.array(op, { maxLength: 25 }), async (ops: Op[]) => {
        // Fresh books for each sequence (one migrated DB for speed).
        sqlite.prepare(`DELETE FROM shop_inventory_movements`).run();
        sqlite
          .prepare(`UPDATE shop_inventory_levels SET on_hand = 0, reserved = 0`)
          .run();
        const svc = new ShopService(d1);
        for (const o of ops) {
          try {
            if (o.k === "adjust") await svc.adjustInventory("v", o.n);
            if (o.k === "set")
              await applyMovement(d1, {
                variantId: "v",
                reason: "count",
                change: { set: o.n },
              });
            if (o.k === "reserve") await reserveVariant(d1, "v", o.n);
            if (o.k === "release") await releaseVariant(d1, "v", o.n);
            if (o.k === "commit") await commitVariantSale(d1, "v", o.n);
            if (o.k === "deduct") await deductVariantOnHand(d1, "v", o.n);
            if (o.k === "restore") await restoreVariantOnHand(d1, "v", o.n);
          } catch {
            /* refused writes (below zero) change nothing */
          }
          const l = level("v");
          expect(l.onHand).toBeGreaterThanOrEqual(0);
          expect(l.reserved).toBeGreaterThanOrEqual(0);
          expect(await ledgerMismatches(d1)).toEqual([]);
        }
      }),
      { numRuns: 80 },
    );
  });
});
