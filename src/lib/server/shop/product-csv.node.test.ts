/**
 * Products CSV (#365): parsing, the dry-run plan and applying it,
 * against real migrations over better-sqlite3. The plan must write
 * nothing; apply must go through the same stock path as the editor.
 */
import type Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { ShopService } from "$plugins/shop/service";
import { loadProductIndex } from "./admin-products";
import {
  applyProductImport,
  exportProductsCsv,
  parseMoneyCell,
  parseProductCsv,
  planProductImport,
} from "./product-csv";

const owner = vi.hoisted(() => ({
  value: null as null | {
    connectorId: string;
    apiKeyId: string | null;
    name: string;
  },
}));
vi.mock("$lib/server/connectors/tonbab", () => ({
  stockOwner: async () => owner.value,
}));
const audit = vi.hoisted(() => ({ actions: [] as string[] }));
vi.mock("$lib/server/audit", () => ({
  logAudit: async (_db: unknown, _user: unknown, action: string) => {
    audit.actions.push(action);
  },
}));

let sqlite: Database.Database;
let d1: D1Database;
let svc: ShopService;
let teeId: string;

const onHand = (sku: string) =>
  (
    sqlite
      .prepare(
        `SELECT l.on_hand AS n FROM shop_inventory_levels l
         JOIN shop_inventory_items i ON i.id = l.item_id
         JOIN shop_product_variants v ON v.id = i.variant_id
         WHERE v.sku = ? AND l.location_id = 'default'`,
      )
      .get(sku) as { n: number }
  ).n;

function deps() {
  return {
    env: { DB: d1 } as unknown as NonNullable<App.Platform["env"]>,
    platform: undefined,
    content: {} as never,
    userId: "user_1",
  };
}

beforeEach(async () => {
  owner.value = null;
  audit.actions = [];
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  svc = new ShopService(d1);
  teeId = await svc.createProduct({
    status: "active",
    vendor: "Studio",
    localizations: { en: { title: "Classic Tee" }, th: { title: "เสื้อยืด" } },
    variants: [
      {
        sku: "TEE-S",
        priceSatang: 19900,
        costSatang: 8000,
        initialOnHand: 3,
        optionValueIds: [],
      },
    ],
  });
});

describe("parseProductCsv", () => {
  it("reads money the way people type it", () => {
    expect(parseMoneyCell("1,290.5")).toBe(129050);
    expect(parseMoneyCell("฿199")).toBe(19900);
    expect(parseMoneyCell("")).toBeNull();
    expect(parseMoneyCell("12.345")).toBeNaN();
  });

  it("accepts our columns and Shopify's, and flags bad rows", () => {
    const parsed = parseProductCsv(
      "Variant SKU,Title,Variant Price,Cost per item,Variant Inventory Qty\n" +
        "A,Alpha,100,40,5\n" +
        ",No sku,1,,\n" +
        "a,Dup,1,,\n" +
        "B,Beta,abc,,\n" +
        "C,Gamma,10,,-1\n",
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.rows.map((r) => r.error)).toEqual([
      null,
      "sku_missing",
      "duplicate_sku",
      "bad_price",
      "bad_stock",
    ]);
    expect(parsed.rows[0]).toMatchObject({
      line: 2,
      sku: "A",
      priceSatang: 10000,
      costSatang: 4000,
      stock: 5,
    });
  });

  it("refuses a file without a sku column", () => {
    expect(parseProductCsv("title,price\nA,1\n")).toEqual({
      ok: false,
      error: "no_sku_column",
    });
  });
});

describe("planProductImport", () => {
  it("plans updates and creates without writing anything", async () => {
    const parsed = parseProductCsv(
      "sku,title,price,cost,stock\n" +
        "TEE-S,Renamed,249,90,10\n" +
        "MUG,Coffee Mug,350,,4\n" +
        "NEW-TH,แก้ว,100,,\n" +
        "NOPRICE,Thing,,,\n",
    );
    if (!parsed.ok) throw new Error("parse");
    const plan = await planProductImport(d1, parsed.rows);
    expect(plan.rows.map((r) => [r.sku, r.kind, r.error])).toEqual([
      ["TEE-S", "update", null],
      ["MUG", "create", null],
      ["NEW-TH", "error", "title_not_ascii"],
      ["NOPRICE", "error", "new_needs_price"],
    ]);
    expect(plan.rows[0].changes).toEqual([
      { field: "price", from: 19900, to: 24900 },
      { field: "cost", from: 8000, to: 9000 },
      { field: "stock", from: 3, to: 10 },
    ]);
    expect(plan.rows[0].notes).toEqual(["title_ignored"]);
    expect(plan.counts).toEqual({
      create: 1,
      update: 1,
      unchanged: 0,
      error: 2,
    });
    // Dry run: nothing moved.
    expect(onHand("TEE-S")).toBe(3);
    expect(
      sqlite.prepare(`SELECT count(*) AS n FROM shop_products`).get(),
    ).toEqual({ n: 1 });
  });

  it("skips the stock column while a connector owns stock", async () => {
    owner.value = { connectorId: "c1", apiKeyId: null, name: "Tonbab" };
    const parsed = parseProductCsv("sku,stock\nTEE-S,50\n");
    if (!parsed.ok) throw new Error("parse");
    const plan = await planProductImport(d1, parsed.rows);
    expect(plan.stockOwner).toBe("Tonbab");
    expect(plan.rows[0]).toMatchObject({
      kind: "unchanged",
      notes: ["stock_owned"],
    });
  });

  it("refuses a new product whose title is already a product", async () => {
    const parsed = parseProductCsv("sku,title,price\nTEE-XL,Classic Tee,1\n");
    if (!parsed.ok) throw new Error("parse");
    const plan = await planProductImport(d1, parsed.rows);
    expect(plan.rows[0]).toMatchObject({
      kind: "error",
      error: "handle_taken",
    });
  });
});

describe("applyProductImport", () => {
  it("writes price, cost and stock, and creates draft products", async () => {
    const parsed = parseProductCsv(
      "sku,title,title_th,price,cost,stock\nTEE-S,,,249,90,10\nMUG,Coffee Mug,แก้วกาแฟ,350,120,4\n",
    );
    if (!parsed.ok) throw new Error("parse");
    const result = await applyProductImport(
      deps(),
      await planProductImport(d1, parsed.rows),
    );
    expect(result).toEqual({ created: 1, updated: 1, failed: [] });
    expect(onHand("TEE-S")).toBe(10);
    expect(onHand("MUG")).toBe(4);

    const rows = await loadProductIndex(drizzle(d1));
    const tee = rows.find((r) => r.id === teeId)!;
    expect(tee).toMatchObject({ priceFromSatang: 24900, marginMinBp: 6386 });
    const mug = rows.find((r) => r.title === "Coffee Mug")!;
    expect(mug).toMatchObject({
      status: "draft",
      inventoryValueSatang: 480 * 100,
    });

    // The stock move is audited like a manual adjustment.
    expect(audit.actions).toEqual(
      expect.arrayContaining([
        "inventory.adjusted",
        "product.updated",
        "product.created",
      ]),
    );
  });

  it("round-trips its own export without changes", async () => {
    const parsed = parseProductCsv(await exportProductsCsv(d1));
    if (!parsed.ok) throw new Error("parse");
    const plan = await planProductImport(d1, parsed.rows);
    expect(plan.counts).toEqual({
      create: 0,
      update: 0,
      unchanged: 1,
      error: 0,
    });
    expect(plan.rows[0].notes).toEqual([]);
  });
});
