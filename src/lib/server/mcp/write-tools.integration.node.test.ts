/**
 * MCP write tools: role gates, preview + confirm token, audit, and the
 * real services underneath (migrated SQLite).
 */
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { D1ContentProvider } from "$lib/server/content/providers/d1";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { ShopService } from "$plugins/shop/service";
import { handleMessage } from "./protocol";
import type { McpPrincipal } from "./principal";
import type { ToolContext } from "./tools";

const audit = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("$lib/server/audit", () => ({ logAudit: audit }));

const ORIGIN = "https://shop.example";
const NOW = new Date().toISOString();

let sqlite: Database.Database;
let d1: D1Database;
let content: D1ContentProvider;

// Tool results are asserted field-by-field.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

function addUser(id: string, role: string) {
  sqlite
    .prepare(
      "INSERT INTO users (id, name, email, email_verified, role, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)",
    )
    .run(id, `User ${id}`, `${id}@example.com`, role, NOW, NOW);
}

function ctxFor(
  userId: string | null,
  opts: { scopes?: string[]; keyScopes?: string[] } = {},
): ToolContext {
  const row = userId
    ? (sqlite.prepare("SELECT * FROM users WHERE id = ?").get(userId) as {
        id: string;
        name: string;
        email: string;
        role: string;
      })
    : null;
  const principal: McpPrincipal = {
    via: opts.keyScopes ? "apikey" : "oauth",
    user: row
      ? {
          id: row.id,
          name: row.name,
          email: row.email,
          emailVerified: true,
          image: null,
          role: row.role as never,
          createdAt: "",
          updatedAt: "",
        }
      : null,
    oauthScopes: (opts.keyScopes
      ? null
      : (opts.scopes ?? ["mcp:read", "mcp:write"])) as never,
    keyScopes: (opts.keyScopes ?? null) as never,
    clientName: "Claude",
    credentialId: `cred-${userId}`,
  };
  return {
    principal,
    content,
    d1,
    origin: ORIGIN,
    shopEnabled: async () => true,
  };
}

async function call(
  ctx: ToolContext,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Json> {
  return handleMessage(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
    ctx,
  );
}
async function listNames(ctx: ToolContext): Promise<string[]> {
  const r: Json = await handleMessage(
    { jsonrpc: "2.0", id: 1, method: "tools/list" },
    ctx,
  );
  return r.result.tools.map((t: { name: string }) => t.name);
}

beforeEach(() => {
  audit.mockClear();
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  content = new D1ContentProvider(d1);
  addUser("u-admin", "admin");
  addUser("u-editor", "editor");
  addUser("u-author", "author");
  addUser("u-author2", "author");
});

describe("who sees which write tools", () => {
  it("a read-only grant sees no write tools at all", async () => {
    const names = await listNames(ctxFor("u-admin", { scopes: ["mcp:read"] }));
    expect(names).not.toContain("create_article_draft");
    expect(names).not.toContain("fulfill_order");
    const r = await call(
      ctxFor("u-admin", { scopes: ["mcp:read"] }),
      "create_article_draft",
      { en: { title: "X" } },
    );
    expect(r.error.message).toMatch(/Unknown tool/);
  });

  it("roles gate tools the same way the admin does", async () => {
    const author = await listNames(ctxFor("u-author"));
    expect(author).toEqual(
      expect.arrayContaining(["create_article_draft", "update_article"]),
    );
    expect(author).not.toContain("publish_article");
    expect(author).not.toContain("adjust_inventory");
    const editor = await listNames(ctxFor("u-editor"));
    expect(editor).toEqual(
      expect.arrayContaining([
        "publish_article",
        "create_page_draft",
        "adjust_inventory",
        "update_variant_price",
      ]),
    );
    expect(editor).not.toContain("fulfill_order");
    const admin = await listNames(ctxFor("u-admin"));
    expect(admin).toEqual(
      expect.arrayContaining(["fulfill_order", "add_order_note"]),
    );
  });

  it("an API key needs the matching write scope", async () => {
    const noWrite = await listNames(
      ctxFor("u-admin", { keyScopes: ["*:read", "orders:read"] }),
    );
    expect(
      noWrite.filter((n) =>
        /create|update|publish|adjust|fulfill|note/.test(n),
      ),
    ).toEqual([]);
    const withWrite = await listNames(
      ctxFor("u-admin", { keyScopes: ["orders:write", "inventory:write"] }),
    );
    expect(withWrite).toEqual(
      expect.arrayContaining(["add_order_note", "adjust_inventory"]),
    );
    expect(withWrite).not.toContain("fulfill_order"); // needs fulfillments:write
  });

  it("no write tool is offered without a user behind the credential", async () => {
    const names = await listNames(
      ctxFor(null, {
        keyScopes: ["articles:write", "orders:write", "inventory:write"],
      }),
    );
    expect(
      names.filter((n) => /create|update|publish|adjust|fulfill|note/.test(n)),
    ).toEqual([]);
  });

  it("every write tool is annotated as a write", async () => {
    const r: Json = await handleMessage(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      ctxFor("u-admin"),
    );
    const writes = r.result.tools.filter(
      (t: Json) => !t.annotations.readOnlyHint,
    );
    // +2 in #368 part 4: create_purchase_order, receive_purchase_order.
    // +3 in part 5: create_transfer, move_transfer, record_stock_count.
    // +2 in part 6: set_reorder_point, set_cost_method.
    expect(writes.length).toBe(17);
  });
});

describe("articles", () => {
  it("creates a draft, never published, and audits it with the client as actor", async () => {
    const r = await call(ctxFor("u-author"), "create_article_draft", {
      en: { title: "New Arrivals for Songkran", body: "Hello" },
      th: { title: "สินค้าใหม่รับสงกรานต์", body: "สวัสดี" },
    });
    expect(r.result.isError).toBe(false);
    const { id, slug, status } = r.result.structuredContent;
    expect(status).toBe("draft");
    expect(slug).toBe("new-arrivals-for-songkran");
    const a = await content.getArticle(id);
    expect(a?.authorId).toBe("u-author");
    expect(a?.localizations.th?.title).toBe("สินค้าใหม่รับสงกรานต์");
    expect(audit).toHaveBeenCalledWith(
      d1,
      "u-author",
      "mcp.create_article_draft",
      id,
      expect.objectContaining({ actor: "mcp:Claude" }),
    );
  });

  it("refuses a Thai-only title (no slug possible)", async () => {
    const r = await call(ctxFor("u-author"), "create_article_draft", {
      en: { title: "สวัสดี" },
    });
    expect(r.result.isError).toBe(true);
  });

  it("authors may update only their own articles; fields not passed are kept", async () => {
    const mine = await content.createArticle({
      authorId: "u-author",
      localizations: { en: { title: "Mine", excerpt: "e", body: "b" } },
    });
    const theirs = await content.createArticle({
      authorId: "u-author2",
      localizations: { en: { title: "Theirs", excerpt: "e", body: "b" } },
    });
    const ok = await call(ctxFor("u-author"), "update_article", {
      id: mine.id,
      en: { body: "new body" },
      th: { title: "ของฉัน" },
    });
    expect(ok.result.isError).toBe(false);
    const after = await content.getArticle(mine.id);
    expect(after?.localizations.en?.title).toBe("Mine");
    expect(after?.localizations.en?.body).toBe("new body");
    expect(after?.localizations.th?.title).toBe("ของฉัน");
    const no = await call(ctxFor("u-author"), "update_article", {
      id: theirs.id,
      en: { body: "x" },
    });
    expect(no.result.isError).toBe(true);
    expect((await content.getArticle(theirs.id))?.localizations.en?.body).toBe(
      "b",
    );
  });

  it("publish is two-step: preview changes nothing; a wrong or stale token is refused; the right one publishes", async () => {
    const a = await content.createArticle({
      authorId: "u-author",
      localizations: { en: { title: "Launch", excerpt: "e", body: "Body" } },
    });
    const ctx = ctxFor("u-editor");
    const preview = await call(ctx, "publish_article", { id: a.id });
    expect(preview.result.structuredContent.preview).toBe(true);
    expect(preview.result.content[0].text).toMatch(/PREVIEW/);
    expect((await content.getArticle(a.id))?.status).toBe("draft");
    expect(audit).not.toHaveBeenCalled();

    const wrong = await call(ctx, "publish_article", {
      id: a.id,
      confirm: "0".repeat(24),
    });
    expect(wrong.result.isError).toBe(true);

    // Someone edits the article between preview and confirm → stale.
    await new Promise((r) => setTimeout(r, 5));
    await content.updateArticle(a.id, {
      localizations: { en: { title: "Launch!", excerpt: "e", body: "Body" } },
    });
    const stale = await call(ctx, "publish_article", {
      id: a.id,
      confirm: preview.result.structuredContent.confirm,
    });
    expect(stale.result.isError).toBe(true);
    expect((await content.getArticle(a.id))?.status).toBe("draft");

    const fresh = await call(ctx, "publish_article", { id: a.id });
    const done = await call(ctx, "publish_article", {
      id: a.id,
      confirm: fresh.result.structuredContent.confirm,
    });
    expect(done.result.isError).toBe(false);
    const pub = await content.getArticle(a.id);
    expect(pub?.status).toBe("published");
    expect(pub?.publishedAt).toBeTruthy();
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("a confirm token from one user does not work for another", async () => {
    addUser("u-editor2", "editor");
    const a = await content.createArticle({
      authorId: "u-author",
      localizations: { en: { title: "T", excerpt: "e", body: "B" } },
    });
    const p = await call(ctxFor("u-editor"), "publish_article", { id: a.id });
    const r = await call(ctxFor("u-editor2"), "publish_article", {
      id: a.id,
      confirm: p.result.structuredContent.confirm,
    });
    expect(r.result.isError).toBe(true);
  });
});

describe("pages", () => {
  it("creates a draft page; editing a live page needs confirmation", async () => {
    const ctx = ctxFor("u-editor");
    const r = await call(ctx, "create_page_draft", {
      en: { title: "About Us", body: "We are…" },
    });
    expect(r.result.structuredContent.status).toBe("draft");
    const id = r.result.structuredContent.id;

    const draftEdit = await call(ctx, "update_page", {
      id,
      en: { body: "Edited" },
    });
    expect(draftEdit.result.structuredContent.preview).toBeUndefined();
    expect((await content.getPage(id))?.localizations.en?.body).toBe("Edited");

    await content.updatePage(id, { status: "published", publishedAt: NOW });
    const live = await call(ctx, "update_page", {
      id,
      en: { body: "Live edit" },
    });
    expect(live.result.structuredContent.preview).toBe(true);
    expect((await content.getPage(id))?.localizations.en?.body).toBe("Edited");
    const ok = await call(ctx, "update_page", {
      id,
      en: { body: "Live edit" },
      confirm: live.result.structuredContent.confirm,
    });
    expect(ok.result.isError).toBe(false);
    expect((await content.getPage(id))?.localizations.en?.body).toBe(
      "Live edit",
    );
  });
});

describe("shop", () => {
  let variantId = "";
  let productId = "";
  beforeEach(async () => {
    const svc = new ShopService(d1);
    productId = await svc.createProduct({
      status: "active",
      localizations: { en: { title: "Classic Tee" } },
      variants: [{ sku: "CT-001", priceSatang: 19900, optionValueIds: [] }],
    });
    variantId = (await svc.getProduct(productId))!.variants[0].id;
  });

  it("adjust_inventory previews, then applies; set_on_hand computes the delta; can't go negative", async () => {
    const ctx = ctxFor("u-editor");
    const p = await call(ctx, "adjust_inventory", {
      sku: "CT-001",
      set_on_hand: 12,
    });
    expect(p.result.structuredContent).toMatchObject({ preview: true, to: 12 });
    const done = await call(ctx, "adjust_inventory", {
      sku: "CT-001",
      set_on_hand: 12,
      confirm: p.result.structuredContent.confirm,
    });
    expect(done.result.isError).toBe(false);
    expect(done.result.structuredContent.on_hand).toBe(12);
    const neg = await call(ctx, "adjust_inventory", {
      sku: "CT-001",
      delta: -50,
    });
    expect(neg.result.isError).toBe(true);
    const both = await call(ctx, "adjust_inventory", {
      sku: "CT-001",
      delta: 1,
      set_on_hand: 3,
    });
    expect(both.result.isError).toBe(true);
  });

  it("create_purchase_order saves a draft or an ordered PO; receive_purchase_order previews, then books stock (#368)", async () => {
    sqlite
      .prepare(
        `INSERT INTO shop_suppliers (id, name, created_at, updated_at) VALUES ('sup-1', 'Siam Supply', ?, ?)`,
      )
      .run(NOW, NOW);
    const ctx = ctxFor("u-admin");
    expect(await listNames(ctxFor("u-editor"))).not.toContain(
      "create_purchase_order",
    );
    const draft = await call(ctx, "create_purchase_order", {
      lines: [{ sku: "CT-001", qty: 3 }],
    });
    expect(draft.result.structuredContent).toMatchObject({
      number: "PO-0001",
      status: "draft",
    });
    const po = await call(ctx, "create_purchase_order", {
      supplier_id: "sup-1",
      ordered: true,
      lines: [{ sku: "CT-001", qty: 4, unit_cost: 55.5 }],
    });
    expect(po.result.structuredContent).toMatchObject({
      number: "PO-0002",
      status: "ordered",
      total_satang: 22200,
    });
    const id = po.result.structuredContent.id;
    const preview = await call(ctx, "receive_purchase_order", {
      id,
      all: true,
    });
    expect(preview.result.structuredContent).toMatchObject({
      preview: true,
      units: 4,
    });
    const before = (await new ShopService(d1).getProduct(productId))!
      .variants[0].inventory!.onHand;
    const done = await call(ctx, "receive_purchase_order", {
      id,
      all: true,
      confirm: preview.result.structuredContent.confirm,
    });
    expect(done.result.isError).toBe(false);
    expect(done.result.structuredContent).toMatchObject({
      status: "received",
      received_units: 4,
    });
    const after = (await new ShopService(d1).getProduct(productId))!.variants[0]
      .inventory!.onHand;
    expect(after - before).toBe(4);
    const again = await call(ctx, "receive_purchase_order", { id, all: true });
    expect(again.result.isError).toBe(true);
  });

  it("create_transfer, move_transfer and record_stock_count move stock only after confirm (#368)", async () => {
    sqlite
      .prepare(
        `INSERT INTO shop_locations (id, name, is_default, active, created_at, updated_at) VALUES ('wh', 'Warehouse', 0, 1, ?, ?)`,
      )
      .run(NOW, NOW);
    const ctx = ctxFor("u-admin");
    expect(await listNames(ctxFor("u-editor"))).not.toContain("move_transfer");
    const level = (loc: string) =>
      (
        sqlite
          .prepare(
            `SELECT COALESCE((SELECT l.on_hand FROM shop_inventory_levels l JOIN shop_inventory_items i ON i.id = l.item_id WHERE i.variant_id = ? AND l.location_id = ?), 0) AS n`,
          )
          .get(variantId, loc) as { n: number }
      ).n;
    // Count 10 at the default location first.
    const count = await call(ctx, "record_stock_count", {
      location: "default",
      lines: [{ sku: "CT-001", counted: 10 }],
    });
    expect(count.result.structuredContent).toMatchObject({
      preview: true,
      lines: [{ sku: "CT-001", on_hand: 0, counted: 10 }],
    });
    expect(level("default")).toBe(0);
    const applied = await call(ctx, "record_stock_count", {
      location: "default",
      lines: [{ sku: "CT-001", counted: 10 }],
      confirm: count.result.structuredContent.confirm,
    });
    expect(applied.result.structuredContent).toMatchObject({
      number: "SC-0001",
      status: "applied",
      changed_lines: 1,
    });
    expect(level("default")).toBe(10);

    const t = await call(ctx, "create_transfer", {
      from: "default",
      to: "wh",
      lines: [{ sku: "CT-001", qty: 2 }],
    });
    expect(t.result.structuredContent).toMatchObject({
      number: "TR-0001",
      status: "draft",
    });
    const id = t.result.structuredContent.id;
    const preview = await call(ctx, "move_transfer", { id, to: "in_transit" });
    expect(preview.result.structuredContent).toMatchObject({ preview: true });
    expect(level("default")).toBe(10);
    const shipped = await call(ctx, "move_transfer", {
      id,
      to: "in_transit",
      confirm: preview.result.structuredContent.confirm,
    });
    expect(shipped.result.structuredContent).toMatchObject({
      status: "in_transit",
      moved_units: 2,
    });
    expect(level("default")).toBe(8);
    const recv = await call(ctx, "move_transfer", { id, to: "received" });
    await call(ctx, "move_transfer", {
      id,
      to: "received",
      confirm: recv.result.structuredContent.confirm,
    });
    expect(level("wh")).toBe(2);
  });

  it("update_variant_price previews with a big-change warning, then applies", async () => {
    const ctx = ctxFor("u-editor");
    const p = await call(ctx, "update_variant_price", {
      variant_id: variantId,
      price_satang: 1990,
    });
    expect(p.result.content[0].text).toMatch(/WARNING/);
    const r = await call(ctx, "update_variant_price", {
      variant_id: variantId,
      price_satang: 1990,
      confirm: p.result.structuredContent.confirm,
    });
    expect(r.result.isError).toBe(false);
    const v = (await new ShopService(d1).getProduct(
      (
        sqlite
          .prepare("SELECT product_id FROM shop_product_variants WHERE id = ?")
          .get(variantId) as { product_id: string }
      ).product_id,
    ))!.variants[0];
    expect(v.priceSatang).toBe(1990);
    const badCompare = await call(ctx, "update_variant_price", {
      variant_id: variantId,
      price_satang: 2000,
      compare_at_satang: 1000,
    });
    expect(badCompare.result.isError).toBe(true);
  });

  async function pairTonbab(capabilities: string[]) {
    const { createConnector } = await import("$lib/server/connectors");
    return createConnector(d1, {
      kind: "tonbab",
      actorId: null,
      status: "active",
      capabilities,
    });
  }

  it("adjust_inventory refuses stock a paired Tonbab owns", async () => {
    await pairTonbab(["inventory.sync"]);
    const r = await call(ctxFor("u-editor"), "adjust_inventory", {
      sku: "CT-001",
      delta: 5,
    });
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toMatch(/managed in Tonbab/);
  });

  it("update_variant_price refuses a price Tonbab owns, still allows compare-at", async () => {
    const c = await pairTonbab(["products.sync"]);
    const productId = (
      sqlite
        .prepare("SELECT product_id FROM shop_product_variants WHERE id = ?")
        .get(variantId) as { product_id: string }
    ).product_id;
    sqlite
      .prepare(
        `INSERT INTO connector_products (connector_id, external_id, product_id, revision, snapshot,
           sell_online, received_at, synced_at, created_at, updated_at)
         VALUES (?, 'tp1', ?, 1, '{}', 1, ?, ?, ?, ?)`,
      )
      .run(c.id, productId, NOW, NOW, NOW, NOW);
    sqlite
      .prepare(
        `INSERT INTO connector_variant_links (connector_id, external_variant_id, external_product_id, variant_id, created_at)
         VALUES (?, 'tv1', 'tp1', ?, ?)`,
      )
      .run(c.id, variantId, NOW);
    const ctx = ctxFor("u-editor");
    const r = await call(ctx, "update_variant_price", {
      variant_id: variantId,
      price_satang: 15000,
    });
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toMatch(/managed in Tonbab/);
    const ok = await call(ctx, "update_variant_price", {
      variant_id: variantId,
      price_satang: 19900,
      compare_at_satang: 25000,
    });
    expect(ok.result.isError).toBe(false);
  });

  function seedPaidOrder(id: string) {
    sqlite
      .prepare(
        `INSERT INTO shop_orders (id, order_number, email, status, financial_status, subtotal_satang, total_satang, created_at, updated_at, paid_at)
         VALUES (?, ?, 'buyer@example.com', 'paid', 'paid', 19900, 19900, ?, ?, ?)`,
      )
      .run(id, `KHP-2026-${id}`, NOW, NOW, NOW);
  }

  it("add_order_note is one-step and records the client", async () => {
    seedPaidOrder("o1");
    const r = await call(ctxFor("u-admin"), "add_order_note", {
      order_number: "KHP-2026-o1",
      message: "Customer asked for gift wrap",
    });
    expect(r.result.isError).toBe(false);
    const ev = sqlite
      .prepare(
        "SELECT message FROM shop_order_events WHERE order_id = 'o1' ORDER BY rowid DESC",
      )
      .get() as { message: string };
    expect(ev.message).toMatch(/gift wrap[\s\S]*via Claude/);
  });

  it("fulfill_order is two-step and marks the order fulfilled", async () => {
    seedPaidOrder("o2");
    const ctx = ctxFor("u-admin");
    const p = await call(ctx, "fulfill_order", {
      order_id: "o2",
      carrier: "thailand_post",
      tracking_number: "EX123456789TH",
    });
    if (p.result.isError) throw new Error(p.result.content[0].text);
    expect(p.result.structuredContent.preview).toBe(true);
    const r = await call(ctx, "fulfill_order", {
      order_id: "o2",
      carrier: "thailand_post",
      tracking_number: "EX123456789TH",
      confirm: p.result.structuredContent.confirm,
    });
    expect(r.result.isError).toBe(false);
    const o = sqlite
      .prepare("SELECT fulfillment_status FROM shop_orders WHERE id = 'o2'")
      .get() as { fulfillment_status: string };
    expect(o.fulfillment_status).toBe("fulfilled");
    expect(r.result.structuredContent.emailed).toBe(false); // no platform env in tests
  });

  it("set_reorder_point is one step; low_stock reads it; set_cost_method previews, then saves (#368)", async () => {
    const ctx = ctxFor("u-admin");
    expect(await listNames(ctxFor("u-editor"))).not.toContain(
      "set_reorder_point",
    );
    // Untracked stock never shows; the variant has 0 on hand, so it is
    // low against the store line (5) already.
    const before = await call(ctx, "low_stock", {});
    expect(before.result.structuredContent.items).toMatchObject([
      {
        sku: "CT-001",
        available: 0,
        effective_reorder_point: 5,
        suggested_qty: 10,
      },
    ]);
    const set = await call(ctx, "set_reorder_point", {
      items: [{ sku: "CT-001", reorder_point: 3, reorder_qty: 24 }],
    });
    expect(set.result.isError).toBe(false);
    expect(set.result.structuredContent).toMatchObject({
      updated: 1,
      items: [
        { sku: "CT-001", reorder_point: 3, reorder_qty: 24, changed: true },
      ],
    });
    const after = await call(ctx, "low_stock", {});
    expect(after.result.structuredContent.items[0]).toMatchObject({
      reorder_point: 3,
      reorder_qty: 24,
      suggested_qty: 24,
    });
    const bad = await call(ctx, "set_reorder_point", {
      items: [{ sku: "CT-001", reorder_point: -1 }],
    });
    expect(bad.result.isError).toBe(true);

    const cm = await call(ctx, "get_cost_method", {});
    expect(cm.result.structuredContent).toEqual({ method: "average" });
    const p = await call(ctx, "set_cost_method", { method: "last" });
    expect(p.result.structuredContent).toMatchObject({
      preview: true,
      from: "average",
      to: "last",
    });
    const stillAverage = await call(ctx, "get_cost_method", {});
    expect(stillAverage.result.structuredContent.method).toBe("average");
    const ok = await call(ctx, "set_cost_method", {
      method: "last",
      confirm: p.result.structuredContent.confirm,
    });
    expect(ok.result.structuredContent).toMatchObject({ method: "last" });

    const value = await call(ctx, "inventory_value", { by: "vendor" });
    expect(value.result.structuredContent).toMatchObject({
      by: "vendor",
      cost_method: "last",
      totals: { units: 0, value_satang: 0 },
    });
    const moves = await call(ctx, "stock_movement_report", { sku: "CT-001" });
    expect(moves.result.structuredContent.summary.movements).toBe(0);
    const unknown = await call(ctx, "stock_movement_report", { sku: "NOPE" });
    expect(unknown.result.isError).toBe(true);
  });

  it("refunds are not offered at all", async () => {
    const names = await listNames(ctxFor("u-admin"));
    expect(names.some((n) => /refund/.test(n))).toBe(false);
  });
});
