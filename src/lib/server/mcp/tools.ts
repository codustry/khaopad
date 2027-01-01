/**
 * MCP tool registry.
 *
 * Every tool declares who may see and call it:
 *   - `minRole`: the acting user's role NOW (null = any credential, incl.
 *     a creator-less API key; such tools only touch published content).
 *   - `keyScope`: the API key scope it needs (same names as the Admin API).
 *   - `annotations.readOnlyHint`: OAuth grants without `mcp:write` only
 *     see read-only tools. ChatGPT treats tools without this hint as writes
 *     and asks the user to confirm them.
 * A tool the caller may not use is hidden from tools/list AND refused by
 * tools/call, so a model cannot call what it was never shown.
 */
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { ContentProvider, Locale } from "$lib/server/content/types";
import type { UserRole } from "$lib/server/auth/types";
import { getEnabledPlugins } from "$lib/server/plugins/enabled";
import { ShopService } from "$plugins/shop/service";
import { OrderService } from "$plugins/shop/order-service";
import { shopProductVariants } from "$plugins/shop/schema";
import {
  shopOrderItems,
  shopOrders,
  type ShopOrder,
} from "$plugins/shop/schema-cart";
import {
  decodeCursor,
  encodeCursor,
  int,
  oneOf,
  str,
  ToolInputError,
} from "./args";
import { keyAllows, principalHasRole, type McpPrincipal } from "./principal";
import { WRITE_TOOLS } from "./write-tools";
import { payLinkOffered, payLinkUrl } from "$lib/server/shop/order-access";
import { DEFAULT_LOCALE } from "$lib/i18n";
import { loadHistory } from "$lib/server/shop/inventory-admin";
import { listLocationSummaries } from "$lib/server/shop/locations-admin";
import { fulfilmentLocationId } from "$plugins/shop/locations";
import {
  getPurchaseOrder,
  isPoStatus,
  listPurchaseOrders,
  listSuppliers,
} from "$plugins/shop/purchase-orders";
import { poJson, supplierJson } from "$lib/server/admin-api/purchasing";
import {
  getTransfer,
  isTransferStatus,
  listTransfers,
} from "$plugins/shop/transfers";
import {
  getStockCount,
  isCountStatus,
  listStockCounts,
} from "$plugins/shop/stock-counts";
import { countJson, transferJson } from "$lib/server/admin-api/stock-ops";
import { loadLowStock } from "$lib/server/shop/reorder";
import {
  buildInventoryValue,
  listMovementReport,
  movementSummary,
  parseMovementFilters,
  variantIdForSku,
} from "$lib/server/shop/stock-reports";
import { getCostMethod } from "$plugins/shop/purchase-orders";
import { MOVEMENT_REASONS } from "$plugins/shop/inventory-movements";

export interface ToolContext {
  principal: McpPrincipal;
  content: ContentProvider;
  d1: D1Database;
  origin: string;
  /** Lazily evaluated: whether the shop plugin is enabled. */
  shopEnabled: () => Promise<boolean>;
  /**
   * The Worker platform, for write tools with side effects that need
   * env bindings or waitUntil (shipping email, webhooks, restock
   * notices). Absent in tests: those side effects are then skipped.
   */
  platform?: App.Platform;
}

export interface ToolResult {
  text: string;
  structured?: Record<string, unknown>;
  isError?: boolean;
}

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint: boolean;
  };
  minRole: UserRole | null;
  keyScope: string;
  needsShop?: boolean;
  run(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolResult>;
}

export { ToolInputError };

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const LOCALES: readonly Locale[] = ["en", "th"] as Locale[];
const MAX_BODY = 6000;

function obj(properties: Record<string, unknown>, required: string[] = []) {
  return { type: "object", properties, required, additionalProperties: false };
}
const limitProp = { type: "integer", minimum: 1, maximum: 50, default: 20 };
const cursorProp = {
  type: "string",
  description: "Opaque cursor from a previous page's next_cursor.",
};

function baht(satang: number | null | undefined): string {
  if (satang === null || satang === undefined) return "—";
  return `฿${(satang / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function truncate(
  s: string,
  max = MAX_BODY,
): { text: string; truncated: boolean } {
  return s.length > max
    ? { text: s.slice(0, max), truncated: true }
    : { text: s, truncated: false };
}

function pickTitle(
  locs: Partial<Record<string, { title?: string; name?: string }>>,
): string {
  const l = locs.en ?? locs.th ?? Object.values(locs)[0];
  return (l?.title ?? l?.name ?? "").toString() || "(untitled)";
}

/** Customer PII is visible to admin+ users; API keys also need customers:read. */
export function canSeeCustomerData(p: McpPrincipal): boolean {
  if (!principalHasRole(p, "admin")) return false;
  return p.via === "oauth" || keyAllows(p.keyScopes ?? [], "customers:read");
}

/** Authors only see their own drafts; editors+ see everything. */
function articleVisible(
  p: McpPrincipal,
  a: { status: string; authorId: string },
): boolean {
  if (a.status === "published") return true;
  if (principalHasRole(p, "editor")) return true;
  return !!p.user && p.user.id === a.authorId && principalHasRole(p, "author");
}

// ─── Tools ──────────────────────────────────────────────────

const siteInfo: McpTool = {
  name: "site_info",
  title: "Site info",
  description:
    "Basic facts about this Khao Pad site: name, URL, languages, enabled plugins, and which tools you can use. Call this first.",
  inputSchema: obj({}),
  annotations: READ,
  minRole: null,
  keyScope: "",
  async run(ctx) {
    const settings = await ctx.content.getSettings();
    const plugins = await getEnabledPlugins(ctx.content);
    const structured = {
      site_name: settings.siteName,
      url: ctx.origin,
      default_locale: settings.defaultLocale,
      locales: settings.supportedLocales,
      enabled_plugins: plugins,
      acting_as: ctx.principal.user
        ? { name: ctx.principal.user.name, role: ctx.principal.user.role }
        : null,
      access:
        ctx.principal.via === "oauth"
          ? ctx.principal.oauthScopes
          : ctx.principal.keyScopes,
      money: "Amounts are integer satang (1 THB = 100 satang).",
    };
    return {
      text:
        `${settings.siteName} (${ctx.origin}). Languages: ${settings.supportedLocales.join(", ")} ` +
        `(default ${settings.defaultLocale}). Plugins: ${plugins.join(", ") || "none"}.` +
        (ctx.principal.user
          ? ` Acting as ${ctx.principal.user.name} (${ctx.principal.user.role}).`
          : ""),
      structured,
    };
  },
};

const search: McpTool = {
  name: "search",
  title: "Search the site",
  description:
    "Full-text search across articles, pages and (if the shop is on) products. Returns ids to pass to `fetch`. Published content only unless you are an editor.",
  inputSchema: obj(
    { query: { type: "string", minLength: 1, maxLength: 200 } },
    ["query"],
  ),
  annotations: READ,
  minRole: null,
  keyScope: "articles:read",
  async run(ctx, args) {
    const query = str(args, "query", { required: true, max: 200 })!;
    const editor = principalHasRole(ctx.principal, "editor");
    const results: Array<{
      id: string;
      title: string;
      url: string;
      type: string;
      snippet?: string;
    }> = [];
    const hits = await ctx.content.searchArticles(query, {
      onlyPublished: !editor,
      limit: 10,
    });
    const seen = new Set<string>();
    for (const h of hits) {
      if (seen.has(h.articleId)) continue;
      seen.add(h.articleId);
      const a = await ctx.content.getArticle(h.articleId);
      if (!a || !articleVisible(ctx.principal, a)) continue;
      results.push({
        id: `article:${h.articleId}`,
        title: h.title,
        url: `${ctx.origin}/${h.locale}/blog/${a.slug}`,
        type: "article",
        snippet: h.snippet,
      });
    }
    const needle = query.toLowerCase();
    const pages = await ctx.content.listPages(
      editor ? {} : { onlyPublished: true },
    );
    for (const p of pages) {
      const locs = Object.entries(p.localizations);
      const match = locs.find(([, l]) =>
        `${l?.title ?? ""} ${l?.body ?? ""}`.toLowerCase().includes(needle),
      );
      if (!match) continue;
      results.push({
        id: `page:${p.id}`,
        title: match[1]?.title ?? p.slug,
        url: `${ctx.origin}/${match[0]}/${p.slug}`,
        type: "page",
      });
      if (results.length >= 20) break;
    }
    if (await ctx.shopEnabled()) {
      const shop = new ShopService(ctx.d1);
      const products = await shop.listProducts({
        status: editor ? undefined : "active",
        limit: 200,
      });
      for (const pr of products) {
        if (`${pr.title} ${pr.slug}`.toLowerCase().includes(needle)) {
          results.push({
            id: `product:${pr.id}`,
            title: pr.title,
            url: `${ctx.origin}/en/products/${pr.slug}`,
            type: "product",
          });
        }
        if (results.length >= 30) break;
      }
    }
    return {
      text: results.length
        ? results.map((r) => `- [${r.type}] ${r.title} (id ${r.id})`).join("\n")
        : `No results for "${query}".`,
      structured: { results },
    };
  },
};

const fetchTool: McpTool = {
  name: "fetch",
  title: "Fetch by id",
  description:
    "Fetch the full text of an item returned by `search` (ids look like article:…, page:…, product:…).",
  inputSchema: obj({ id: { type: "string" } }, ["id"]),
  annotations: READ,
  minRole: null,
  keyScope: "articles:read",
  async run(ctx, args) {
    const id = str(args, "id", { required: true, max: 120 })!;
    const [kind, rawId] = id.includes(":")
      ? id.split(/:(.*)/s)
      : ["article", id];
    const editor = principalHasRole(ctx.principal, "editor");
    if (kind === "article") {
      const a = await ctx.content.getArticle(rawId);
      if (!a || !articleVisible(ctx.principal, a))
        throw new ToolInputError("not found");
      const loc =
        a.localizations.en ??
        a.localizations.th ??
        Object.values(a.localizations)[0];
      const body = truncate(loc?.body ?? "");
      return {
        text: `# ${loc?.title ?? a.slug}\n\n${body.text}${body.truncated ? "\n\n[truncated]" : ""}`,
        structured: {
          id,
          title: loc?.title ?? a.slug,
          text: body.text,
          url: `${ctx.origin}/en/blog/${a.slug}`,
          metadata: { status: a.status, locales: Object.keys(a.localizations) },
        },
      };
    }
    if (kind === "page") {
      const p = await ctx.content.getPage(rawId);
      if (!p || (p.status !== "published" && !editor))
        throw new ToolInputError("not found");
      const loc =
        p.localizations.en ??
        p.localizations.th ??
        Object.values(p.localizations)[0];
      const body = truncate(loc?.body ?? "");
      return {
        text: `# ${loc?.title ?? p.slug}\n\n${body.text}`,
        structured: {
          id,
          title: loc?.title ?? p.slug,
          text: body.text,
          url: `${ctx.origin}/en/${p.slug}`,
        },
      };
    }
    if (kind === "product") {
      if (!(await ctx.shopEnabled()))
        throw new ToolInputError("the shop is not enabled");
      const pr = await new ShopService(ctx.d1).getProduct(rawId);
      if (!pr || (pr.status !== "active" && !editor))
        throw new ToolInputError("not found");
      const loc =
        pr.localizations.en ??
        pr.localizations.th ??
        Object.values(pr.localizations)[0];
      const desc = truncate(loc?.descriptionMarkdown ?? "");
      const lines = pr.variants.map(
        (v) =>
          `- ${v.titleCached} (SKU ${v.sku ?? "—"}): ${baht(v.priceSatang)}, available ${v.inventory?.available ?? "untracked"}`,
      );
      return {
        text: `# ${loc?.title ?? pr.slug}\n\n${desc.text}\n\nVariants:\n${lines.join("\n")}`,
        structured: {
          id,
          title: loc?.title ?? pr.slug,
          text: desc.text,
          url: `${ctx.origin}/en/products/${pr.slug}`,
        },
      };
    }
    throw new ToolInputError("unknown id type");
  },
};

const listArticles: McpTool = {
  name: "list_articles",
  title: "List articles",
  description:
    "List blog articles, newest first. Filter by status or text. Authors see published articles plus their own drafts.",
  inputSchema: obj({
    status: { type: "string", enum: ["draft", "published", "archived"] },
    query: { type: "string", maxLength: 200 },
    limit: limitProp,
    cursor: cursorProp,
  }),
  annotations: READ,
  minRole: "author",
  keyScope: "articles:read",
  async run(ctx, args) {
    const limit = int(args, "limit", { min: 1, max: 50, fallback: 20 })!;
    const offset = decodeCursor(str(args, "cursor", { max: 40 }));
    const page = Math.floor(offset / limit) + 1;
    const status = oneOf(args, "status", [
      "draft",
      "published",
      "archived",
    ] as const);
    const editor = principalHasRole(ctx.principal, "editor");
    const res = await ctx.content.listArticles({
      status,
      search: str(args, "query", { max: 200 }),
      authorId:
        !editor && status && status !== "published"
          ? ctx.principal.user?.id
          : undefined,
      page,
      limit,
    });
    const items = res.items
      .filter((a) => articleVisible(ctx.principal, a))
      .map((a) => ({
        id: a.id,
        slug: a.slug,
        title: pickTitle(a.localizations),
        status: a.status,
        locales: Object.keys(a.localizations),
        published_at: a.publishedAt,
        updated_at: a.updatedAt,
      }));
    const next = page * limit < res.total ? encodeCursor(page * limit) : null;
    return {
      text: items.length
        ? items
            .map(
              (a) =>
                `- ${a.title} [${a.status}] id=${a.id} (${a.locales.join("/")})`,
            )
            .join("\n") + (next ? `\n(more: cursor ${next})` : "")
        : "No articles.",
      structured: { items, total: res.total, next_cursor: next },
    };
  },
};

const getArticle: McpTool = {
  name: "get_article",
  title: "Get an article",
  description:
    "Get one article with every language version (title, excerpt, markdown body, SEO fields).",
  inputSchema: obj({ id: { type: "string" }, slug: { type: "string" } }),
  annotations: READ,
  minRole: "author",
  keyScope: "articles:read",
  async run(ctx, args) {
    const id = str(args, "id", { max: 64 });
    const slug = str(args, "slug", { max: 200 });
    if (!id && !slug) throw new ToolInputError('pass "id" or "slug"');
    const a = id
      ? await ctx.content.getArticle(id)
      : await ctx.content.getArticleBySlug(slug!);
    if (!a || !articleVisible(ctx.principal, a))
      throw new ToolInputError("not found");
    const localizations: Record<string, unknown> = {};
    for (const [loc, l] of Object.entries(a.localizations)) {
      if (!l) continue;
      const body = truncate(l.body);
      localizations[loc] = {
        ...l,
        body: body.text,
        body_truncated: body.truncated,
      };
    }
    return {
      text: `${pickTitle(a.localizations)} [${a.status}] — languages: ${Object.keys(a.localizations).join(", ")}`,
      structured: {
        id: a.id,
        slug: a.slug,
        status: a.status,
        category_id: a.categoryId,
        tag_ids: a.tagIds,
        author_id: a.authorId,
        published_at: a.publishedAt,
        updated_at: a.updatedAt,
        localizations,
      },
    };
  },
};

const listPages: McpTool = {
  name: "list_pages",
  title: "List pages",
  description: "List static pages (About, Contact, policies…).",
  inputSchema: obj({
    status: { type: "string", enum: ["draft", "published"] },
  }),
  annotations: READ,
  minRole: "author",
  keyScope: "pages:read",
  async run(ctx, args) {
    const status = oneOf(args, "status", ["draft", "published"] as const);
    const editor = principalHasRole(ctx.principal, "editor");
    const pages = await ctx.content.listPages(
      editor ? (status ? { status } : {}) : { onlyPublished: true },
    );
    const items = pages.slice(0, 100).map((p) => ({
      id: p.id,
      slug: p.slug,
      title: pickTitle(p.localizations),
      status: p.status,
      locales: Object.keys(p.localizations),
    }));
    return {
      text:
        items
          .map((p) => `- ${p.title} [${p.status}] /${p.slug} id=${p.id}`)
          .join("\n") || "No pages.",
      structured: { items },
    };
  },
};

const getPage: McpTool = {
  name: "get_page",
  title: "Get a page",
  description: "Get one page with every language version.",
  inputSchema: obj({ id: { type: "string" }, slug: { type: "string" } }),
  annotations: READ,
  minRole: "author",
  keyScope: "pages:read",
  async run(ctx, args) {
    const id = str(args, "id", { max: 64 });
    const slug = str(args, "slug", { max: 200 });
    if (!id && !slug) throw new ToolInputError('pass "id" or "slug"');
    const p = id
      ? await ctx.content.getPage(id)
      : await ctx.content.getPageBySlug(slug!);
    if (
      !p ||
      (p.status !== "published" && !principalHasRole(ctx.principal, "editor"))
    ) {
      throw new ToolInputError("not found");
    }
    return {
      text: `${pickTitle(p.localizations)} [${p.status}] /${p.slug}`,
      structured: { ...p },
    };
  },
};

const listTaxonomy: McpTool = {
  name: "list_categories_and_tags",
  title: "List categories and tags",
  description:
    "All article categories and tags with their names in each language.",
  inputSchema: obj({}),
  annotations: READ,
  minRole: "author",
  keyScope: "categories:read",
  async run(ctx) {
    const [categories, tags] = await Promise.all([
      ctx.content.listCategories(),
      ctx.content.listTags(),
    ]);
    return {
      text:
        `Categories: ${categories.map((c) => `${pickTitle(c.localizations)} (${c.id})`).join(", ") || "none"}\n` +
        `Tags: ${tags.map((t) => `${pickTitle(t.localizations)} (${t.id})`).join(", ") || "none"}`,
      structured: { categories, tags },
    };
  },
};

const listProducts: McpTool = {
  name: "list_products",
  title: "List products",
  description:
    "List shop products with price-from and stock state, most recently updated first.",
  inputSchema: obj({
    status: { type: "string", enum: ["draft", "active", "archived"] },
    query: { type: "string", maxLength: 200 },
    limit: limitProp,
    cursor: cursorProp,
  }),
  annotations: READ,
  minRole: "editor",
  keyScope: "products:read",
  needsShop: true,
  async run(ctx, args) {
    const limit = int(args, "limit", { min: 1, max: 50, fallback: 20 })!;
    const offset = decodeCursor(str(args, "cursor", { max: 40 }));
    const status = oneOf(args, "status", [
      "draft",
      "active",
      "archived",
    ] as const);
    const q = str(args, "query", { max: 200 })?.toLowerCase();
    const shop = new ShopService(ctx.d1);
    let rows = await shop.listProducts({
      status,
      limit: q ? 200 : limit + 1,
      offset: q ? 0 : offset,
    });
    if (q)
      rows = rows
        .filter((r) => `${r.title} ${r.slug}`.toLowerCase().includes(q))
        .slice(offset, offset + limit + 1);
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map((r) => ({
      id: r.id,
      slug: r.slug,
      title: r.title,
      status: r.status,
      price_from_satang: r.priceFromSatang,
      in_stock: r.inStock,
    }));
    const next = hasMore ? encodeCursor(offset + limit) : null;
    return {
      text:
        items
          .map(
            (p) =>
              `- ${p.title} [${p.status}] from ${baht(p.price_from_satang)}${p.in_stock ? "" : " (out of stock)"} id=${p.id}`,
          )
          .join("\n") || "No products.",
      structured: { items, next_cursor: next },
    };
  },
};

const getProduct: McpTool = {
  name: "get_product",
  title: "Get a product",
  description:
    "Get one product: languages, options, every variant with SKU, price and stock.",
  inputSchema: obj({ id: { type: "string" }, slug: { type: "string" } }),
  annotations: READ,
  minRole: "editor",
  keyScope: "products:read",
  needsShop: true,
  async run(ctx, args) {
    const id = str(args, "id", { max: 64 });
    const slug = str(args, "slug", { max: 200 });
    if (!id && !slug) throw new ToolInputError('pass "id" or "slug"');
    const shop = new ShopService(ctx.d1);
    const pr = id
      ? await shop.getProduct(id)
      : await shop.getProductBySlug(slug!);
    if (!pr) throw new ToolInputError("not found");
    const variants = pr.variants.map((v) => ({
      id: v.id,
      sku: v.sku,
      title: v.titleCached,
      price_satang: v.priceSatang,
      compare_at_satang: v.compareAtSatang,
      status: v.status,
      inventory: v.inventory,
    }));
    return {
      text:
        `${pickTitle(pr.localizations)} [${pr.status}]\n` +
        variants
          .map(
            (v) =>
              `- ${v.title} SKU ${v.sku ?? "—"}: ${baht(v.price_satang)}, available ${v.inventory?.available ?? "untracked"}`,
          )
          .join("\n"),
      structured: {
        id: pr.id,
        slug: pr.slug,
        status: pr.status,
        localizations: pr.localizations,
        variants,
      },
    };
  },
};

const getInventory: McpTool = {
  name: "get_inventory",
  title: "Stock by SKU",
  description: "On-hand, reserved and available stock for one or more SKUs.",
  inputSchema: obj(
    {
      skus: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        maxItems: 50,
      },
    },
    ["skus"],
  ),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const skus = Array.isArray(args.skus)
      ? args.skus.filter((s): s is string => typeof s === "string").slice(0, 50)
      : [];
    if (!skus.length)
      throw new ToolInputError('"skus" must be a non-empty array of strings');
    const db = drizzle(ctx.d1);
    const shop = new ShopService(ctx.d1);
    const items: Array<Record<string, unknown>> = [];
    for (const sku of skus) {
      const v = await db
        .select()
        .from(shopProductVariants)
        .where(eq(shopProductVariants.sku, sku))
        .get();
      if (!v) {
        items.push({ sku, found: false });
        continue;
      }
      const pr = await shop.getProduct(v.productId);
      const full = pr?.variants.find((x) => x.id === v.id);
      items.push({
        sku,
        found: true,
        title: v.titleCached,
        inventory: full?.inventory ?? null,
      });
    }
    return {
      text: items
        .map((i) => {
          const inv = i.inventory as {
            onHand: number;
            reserved: number;
            available: number;
          } | null;
          return i.found
            ? `- ${i.sku}: ${inv ? `${inv.available} available (${inv.onHand} on hand, ${inv.reserved} reserved)` : "not tracked"}`
            : `- ${i.sku}: no such SKU`;
        })
        .join("\n"),
      structured: { items },
    };
  },
};

const listStockMovements: McpTool = {
  name: "list_stock_movements",
  title: "Stock history",
  description:
    "The stock ledger for one variant (by SKU or variant_id): each change to on-hand with its reason, reference and running balance, newest first.",
  inputSchema: obj({
    sku: { type: "string" },
    variant_id: { type: "string" },
    location: { type: "string", maxLength: 64 },
    limit: limitProp,
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const sku = str(args, "sku", { max: 64 });
    const variantId = str(args, "variant_id", { max: 64 });
    if (!sku === !variantId)
      throw new ToolInputError('pass exactly one of "sku" or "variant_id"');
    const v = await drizzle(ctx.d1)
      .select({ id: shopProductVariants.id, sku: shopProductVariants.sku })
      .from(shopProductVariants)
      .where(
        variantId
          ? eq(shopProductVariants.id, variantId)
          : eq(shopProductVariants.sku, sku!),
      )
      .get();
    if (!v) throw new ToolInputError("no such variant");
    const limit = int(args, "limit", { min: 1, max: 50, fallback: 20 })!;
    const location =
      str(args, "location", { max: 64 }) ??
      (await fulfilmentLocationId(ctx.d1));
    const rows = await loadHistory(ctx.d1, v.id, location, limit);
    return {
      text:
        rows
          .map(
            (r) =>
              `- ${r.createdAt.slice(0, 16)} ${r.delta > 0 ? "+" : ""}${r.delta} ${r.reason}${r.refLabel ? ` (${r.refLabel})` : ""} → ${r.balance}${r.note ? ` — ${r.note}` : ""}`,
          )
          .join("\n") || "No stock changes yet.",
      structured: {
        variant_id: v.id,
        sku: v.sku,
        location,
        items: rows.map((r) => ({
          id: r.id,
          delta: r.delta,
          balance: r.balance,
          reason: r.reason,
          ref_type: r.refType,
          ref_id: r.refId,
          note: r.note,
          created_at: r.createdAt,
        })),
      },
    };
  },
};

const listLocationsTool: McpTool = {
  name: "list_locations",
  title: "Stock locations",
  description:
    "Every stock location (shop, warehouse) with units on hand. The default location is where checkout takes stock from.",
  inputSchema: obj({}),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx) {
    const rows = await listLocationSummaries(ctx.d1);
    return {
      text: rows
        .map(
          (l) =>
            `- ${l.name} (${l.id})${l.isDefault ? " — default" : ""}${l.active ? "" : " — off"}${l.fulfilsOnline ? "" : " — no online orders"}: ${l.onHand} on hand`,
        )
        .join("\n"),
      structured: {
        items: rows.map((l) => ({
          id: l.id,
          name: l.name,
          is_default: l.isDefault,
          fulfils_online: l.fulfilsOnline,
          active: l.active,
          on_hand: l.onHand,
          stocked_items: l.stocked,
        })),
      },
    };
  },
};

const listSuppliersTool: McpTool = {
  name: "list_suppliers",
  title: "Suppliers",
  description:
    "Every supplier with Thai tax ID and branch, contact, address and payment terms.",
  inputSchema: obj({}),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx) {
    const rows = await listSuppliers(ctx.d1);
    return {
      text:
        rows
          .map(
            (s) =>
              `- ${s.name} (${s.id})${s.taxId ? ` — tax ID ${s.taxId}/${s.branch ?? "00000"}` : ""}${s.paymentTerms ? ` — ${s.paymentTerms}` : ""}${s.active ? "" : " — off"}`,
          )
          .join("\n") || "No suppliers yet.",
      structured: { items: rows.map(supplierJson) },
    };
  },
};

const listPurchaseOrdersTool: McpTool = {
  name: "list_purchase_orders",
  title: "Purchase orders",
  description:
    "Purchase orders, newest first. Filter by status (open = draft, ordered or partial) or search by number, supplier or SKU.",
  inputSchema: obj({
    status: {
      type: "string",
      enum: [
        "open",
        "draft",
        "ordered",
        "partial",
        "received",
        "closed",
        "cancelled",
      ],
    },
    query: { type: "string", maxLength: 100 },
    limit: limitProp,
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const status = str(args, "status", { max: 20 }) ?? "";
    if (status && status !== "open" && !isPoStatus(status))
      throw new ToolInputError("unknown status");
    const limit = int(args, "limit", { min: 1, max: 50, fallback: 20 })!;
    const rows = await listPurchaseOrders(
      ctx.d1,
      {
        status: status as "open" | "",
        q: str(args, "query", { max: 100 }),
      },
      limit,
    );
    return {
      text:
        rows
          .map(
            (p) =>
              `- ${p.number} (${p.id}) ${p.status} — ${p.supplierName ?? "no supplier"} — ${p.unitsReceived}/${p.unitsOrdered} received${p.expectedAt ? ` — expected ${p.expectedAt}` : ""}`,
          )
          .join("\n") || "No purchase orders.",
      structured: {
        items: rows.map((p) => ({
          id: p.id,
          number: p.number,
          status: p.status,
          supplier_name: p.supplierName,
          location: p.locationId,
          units_ordered: p.unitsOrdered,
          units_received: p.unitsReceived,
          total_satang: p.totalSatang,
          expected_at: p.expectedAt,
        })),
      },
    };
  },
};

const getPurchaseOrderTool: McpTool = {
  name: "get_purchase_order",
  title: "Purchase order",
  description:
    "One purchase order by id or number (PO-0001): lines with ordered, received and unit cost, and each receipt.",
  inputSchema: obj({
    id: { type: "string", maxLength: 64 },
    number: { type: "string", maxLength: 20 },
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const id = str(args, "id", { max: 64 });
    const number = str(args, "number", { max: 20 });
    if (!id === !number)
      throw new ToolInputError('pass exactly one of "id" or "number"');
    const poId =
      id ??
      (
        await ctx.d1
          .prepare(`SELECT id FROM shop_purchase_orders WHERE number = ?1`)
          .bind(number!.trim().toUpperCase())
          .first<{ id: string }>()
      )?.id;
    const po = poId ? await getPurchaseOrder(ctx.d1, poId) : null;
    if (!po) throw new ToolInputError("no such purchase order");
    return {
      text: [
        `${po.number} — ${po.status} — ${po.supplierName ?? "no supplier"} → ${po.locationName}`,
        ...po.lines.map(
          (l) =>
            `- ${l.title}${l.sku ? ` (${l.sku})` : ""}: ${l.qtyReceived}/${l.qtyOrdered}${l.unitCostSatang !== null ? ` at ${(l.unitCostSatang / 100).toFixed(2)} ${po.currency}` : ""}`,
        ),
      ].join("\n"),
      structured: poJson(po),
    };
  },
};

/** A transfer or count by id or by number (TR-0001 / SC-0001). */
async function docIdFrom(
  ctx: ToolContext,
  args: Record<string, unknown>,
  table: "shop_stock_transfers" | "shop_stock_counts",
): Promise<string | undefined> {
  const id = str(args, "id", { max: 64 });
  const number = str(args, "number", { max: 20 });
  if (!id === !number)
    throw new ToolInputError('pass exactly one of "id" or "number"');
  if (id) return id;
  return (
    await ctx.d1
      .prepare(`SELECT id FROM ${table} WHERE number = ?1`)
      .bind(number!.trim().toUpperCase())
      .first<{ id: string }>()
  )?.id;
}

const listTransfersTool: McpTool = {
  name: "list_transfers",
  title: "Stock transfers",
  description:
    "Stock transfers between locations, newest first. Filter by status (open = draft or in transit) or search by number, reference or SKU.",
  inputSchema: obj({
    status: {
      type: "string",
      enum: ["open", "draft", "in_transit", "received", "cancelled"],
    },
    query: { type: "string", maxLength: 100 },
    limit: limitProp,
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const status = str(args, "status", { max: 20 }) ?? "";
    if (status && status !== "open" && !isTransferStatus(status))
      throw new ToolInputError("unknown status");
    const limit = int(args, "limit", { min: 1, max: 50, fallback: 20 })!;
    const rows = await listTransfers(
      ctx.d1,
      { status: status as "open" | "", q: str(args, "query", { max: 100 }) },
      limit,
    );
    return {
      text:
        rows
          .map(
            (t) =>
              `- ${t.number} (${t.id}) ${t.status} — ${t.fromLocationName} → ${t.toLocationName} — ${t.units} units`,
          )
          .join("\n") || "No transfers.",
      structured: {
        items: rows.map((t) => ({
          id: t.id,
          number: t.number,
          status: t.status,
          from: t.fromLocationId,
          to: t.toLocationId,
          units: t.units,
          shipped_at: t.shippedAt,
          received_at: t.receivedAt,
        })),
      },
    };
  },
};

const getTransferTool: McpTool = {
  name: "get_transfer",
  title: "Stock transfer",
  description:
    "One stock transfer by id or number (TR-0001): lines with qty, shipped and received, and what is available at the source.",
  inputSchema: obj({
    id: { type: "string", maxLength: 64 },
    number: { type: "string", maxLength: 20 },
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const id = await docIdFrom(ctx, args, "shop_stock_transfers");
    const t = id ? await getTransfer(ctx.d1, id) : null;
    if (!t) throw new ToolInputError("no such transfer");
    return {
      text: [
        `${t.number} — ${t.status} — ${t.fromLocationName} → ${t.toLocationName}`,
        ...t.lines.map(
          (l) =>
            `- ${l.title}${l.sku ? ` (${l.sku})` : ""}: ${l.qty} (shipped ${l.qtyShipped}, received ${l.qtyReceived})`,
        ),
      ].join("\n"),
      structured: transferJson(t),
    };
  },
};

const listStockCountsTool: McpTool = {
  name: "list_stock_counts",
  title: "Stock counts",
  description:
    "Stock counts, newest first: location, how many lines are counted, and whether it was applied.",
  inputSchema: obj({
    status: { type: "string", enum: ["draft", "applied", "cancelled"] },
    limit: limitProp,
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const status = str(args, "status", { max: 20 }) ?? "";
    if (status && !isCountStatus(status))
      throw new ToolInputError("unknown status");
    const limit = int(args, "limit", { min: 1, max: 50, fallback: 20 })!;
    const rows = await listStockCounts(ctx.d1, { status: status as "" }, limit);
    return {
      text:
        rows
          .map(
            (c) =>
              `- ${c.number} (${c.id}) ${c.status} — ${c.locationName} — ${c.countedCount}/${c.lineCount} counted`,
          )
          .join("\n") || "No stock counts.",
      structured: {
        items: rows.map((c) => ({
          id: c.id,
          number: c.number,
          status: c.status,
          location: c.locationId,
          line_count: c.lineCount,
          counted_count: c.countedCount,
          applied_at: c.appliedAt,
        })),
      },
    };
  },
};

const getStockCountTool: McpTool = {
  name: "get_stock_count",
  title: "Stock count",
  description:
    "One stock count by id or number (SC-0001): each line's on hand, counted quantity and variance.",
  inputSchema: obj({
    id: { type: "string", maxLength: 64 },
    number: { type: "string", maxLength: 20 },
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const id = await docIdFrom(ctx, args, "shop_stock_counts");
    const c = id ? await getStockCount(ctx.d1, id) : null;
    if (!c) throw new ToolInputError("no such stock count");
    const json = countJson(c);
    const off = json.lines.filter((l) => l.variance);
    return {
      text: [
        `${c.number} — ${c.status} — ${c.locationName} — ${c.countedCount}/${c.lineCount} counted`,
        ...off
          .slice(0, 50)
          .map(
            (l) =>
              `- ${l.title}${l.sku ? ` (${l.sku})` : ""}: counted ${l.counted}, on hand ${l.on_hand} (${l.variance! > 0 ? "+" : ""}${l.variance})`,
          ),
      ].join("\n"),
      structured: json,
    };
  },
};

function orderSummary(o: ShopOrder, pii: boolean) {
  return {
    id: o.id,
    order_number: o.orderNumber,
    status: o.status,
    financial_status: o.financialStatus,
    fulfillment_status: o.fulfillmentStatus,
    total_satang: o.totalSatang,
    channel: o.channel,
    created_at: o.createdAt,
    paid_at: o.paidAt,
    ...(pii ? { email: o.email } : {}),
  };
}

const ORDER_STATUSES = [
  "pending",
  "paid",
  "fulfilled",
  "delivered",
  "refunded",
  "cancelled",
] as const;

const listOrders: McpTool = {
  name: "list_orders",
  title: "List orders",
  description:
    "List shop orders, newest first, optionally by status. Customer emails only for admins.",
  inputSchema: obj({
    status: { type: "string", enum: [...ORDER_STATUSES] },
    limit: limitProp,
    cursor: cursorProp,
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "orders:read",
  needsShop: true,
  async run(ctx, args) {
    const limit = int(args, "limit", { min: 1, max: 50, fallback: 20 })!;
    const offset = decodeCursor(str(args, "cursor", { max: 40 }));
    const status = oneOf(args, "status", ORDER_STATUSES);
    const rows = await new OrderService(ctx.d1).listOrders({
      status,
      limit: limit + 1,
      offset,
    });
    const pii = canSeeCustomerData(ctx.principal);
    const items = rows.slice(0, limit).map((o) => orderSummary(o, pii));
    const next = rows.length > limit ? encodeCursor(offset + limit) : null;
    return {
      text:
        items
          .map(
            (o) =>
              `- ${o.order_number} ${o.status}/${o.financial_status}/${o.fulfillment_status} ${baht(o.total_satang)} ${o.created_at.slice(0, 10)}`,
          )
          .join("\n") || "No orders.",
      structured: { items, next_cursor: next },
    };
  },
};

const getOrder: McpTool = {
  name: "get_order",
  title: "Get an order",
  description:
    "One order with its lines, totals, adjustments (refunds) and timeline. Addresses only for admins. " +
    "For an order awaiting payment, admins with customer access also get pay_link: the customer's order page, signed so it opens without their email until the order is paid. Share it only with that customer.",
  inputSchema: obj({
    id: { type: "string" },
    order_number: { type: "string" },
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "orders:read",
  needsShop: true,
  async run(ctx, args) {
    const id = str(args, "id", { max: 64 });
    const number = str(args, "order_number", { max: 64 });
    if (!id && !number) throw new ToolInputError('pass "id" or "order_number"');
    const svc = new OrderService(ctx.d1);
    const o = id ? await svc.getOrder(id) : await svc.getOrderByNumber(number!);
    if (!o) throw new ToolInputError("not found");
    const pii = canSeeCustomerData(ctx.principal);
    const events = await svc.listOrderEvents(o.id);
    // PR 8: the same link as the admin "Copy pay link" (it opens the
    // page with the buyer's details, so customer access is required).
    const secret = ctx.platform?.env?.BETTER_AUTH_SECRET;
    const payLink =
      pii && secret && payLinkOffered(o)
        ? await payLinkUrl({
            origin: ctx.origin,
            locale: DEFAULT_LOCALE,
            orderNumber: o.orderNumber,
            secret,
          })
        : null;
    const structured = {
      ...orderSummary(o, pii),
      subtotal_satang: o.subtotalSatang,
      shipping_satang: o.shippingSatang,
      tax_satang: o.taxSatang,
      discount_satang: o.discountSatang,
      currency: "THB",
      provider: o.providerName,
      ...(payLink ? { pay_link: payLink } : {}),
      lines: o.items.map((i) => ({
        title: i.titleSnapshot,
        sku: i.skuSnapshot,
        quantity: i.quantity,
        unit_price_satang: i.priceSnapshotSatang,
        line_subtotal_satang: i.lineSubtotalSatang,
      })),
      adjustments: o.adjustments,
      timeline: events
        .slice(0, 50)
        .map((e) => ({ at: e.createdAt, kind: e.kind, message: e.message })),
      ...(pii
        ? {
            shipping_address: safeJson(o.shippingAddressJson),
            billing_address: safeJson(o.billingAddressJson),
          }
        : {}),
    };
    return {
      text:
        `${o.orderNumber}: ${o.status} / ${o.financialStatus} / ${o.fulfillmentStatus}, total ${baht(o.totalSatang)}\n` +
        o.items
          .map(
            (i) =>
              `- ${i.quantity} × ${i.titleSnapshot} (${i.skuSnapshot ?? "—"}) ${baht(i.lineSubtotalSatang)}`,
          )
          .join("\n"),
      structured,
    };
  },
};

function safeJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const salesSummary: McpTool = {
  name: "sales_summary",
  title: "Sales summary",
  description:
    "Paid-order totals for a date range (default: last 7 days): order count, gross sales, average order, top products by units. Dates are YYYY-MM-DD (UTC).",
  inputSchema: obj({
    from: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
    to: {
      type: "string",
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      description: "Inclusive.",
    },
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "orders:read",
  needsShop: true,
  async run(ctx, args) {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const toRaw = str(args, "to", { max: 10 });
    const fromRaw = str(args, "from", { max: 10 });
    if ((toRaw && !day.test(toRaw)) || (fromRaw && !day.test(fromRaw))) {
      throw new ToolInputError("dates must be YYYY-MM-DD");
    }
    const toDate = toRaw ? new Date(`${toRaw}T00:00:00Z`) : new Date();
    const end = new Date(
      Date.UTC(
        toDate.getUTCFullYear(),
        toDate.getUTCMonth(),
        toDate.getUTCDate() + 1,
      ),
    );
    const start = fromRaw
      ? new Date(`${fromRaw}T00:00:00Z`)
      : new Date(end.getTime() - 7 * 86400_000);
    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      start >= end
    ) {
      throw new ToolInputError("invalid date range");
    }
    if (end.getTime() - start.getTime() > 400 * 86400_000)
      throw new ToolInputError("range is limited to 400 days");
    const db = drizzle(ctx.d1);
    const inRange = and(
      gte(shopOrders.paidAt, start.toISOString()),
      lt(shopOrders.paidAt, end.toISOString()),
    );
    const totals = await db
      .select({
        orders: sql<number>`count(*)`,
        gross: sql<number>`coalesce(sum(${shopOrders.totalSatang}), 0)`,
      })
      .from(shopOrders)
      .where(inRange)
      .get();
    const top = await db
      .select({
        title: shopOrderItems.titleSnapshot,
        sku: shopOrderItems.skuSnapshot,
        units: sql<number>`sum(${shopOrderItems.quantity})`,
        revenue: sql<number>`sum(${shopOrderItems.lineSubtotalSatang})`,
      })
      .from(shopOrderItems)
      .innerJoin(shopOrders, eq(shopOrders.id, shopOrderItems.orderId))
      .where(inRange)
      .groupBy(shopOrderItems.titleSnapshot, shopOrderItems.skuSnapshot)
      .orderBy(sql`sum(${shopOrderItems.quantity}) desc`)
      .limit(10)
      .all();
    const orders = Number(totals?.orders ?? 0);
    const gross = Number(totals?.gross ?? 0);
    const structured = {
      from: start.toISOString().slice(0, 10),
      to_exclusive: end.toISOString().slice(0, 10),
      paid_orders: orders,
      gross_satang: gross,
      average_order_satang: orders ? Math.round(gross / orders) : 0,
      top_products: top.map((t) => ({
        ...t,
        units: Number(t.units),
        revenue: Number(t.revenue),
      })),
      note: "Gross = paid order totals incl. VAT and shipping, before refunds.",
    };
    return {
      text:
        `${structured.from} → ${structured.to_exclusive} (exclusive): ${orders} paid orders, ${baht(gross)} gross, ` +
        `${baht(structured.average_order_satang)} average.\nTop products:\n` +
        (structured.top_products
          .map((t) => `- ${t.title}: ${t.units} units, ${baht(t.revenue)}`)
          .join("\n") || "- none"),
      structured,
    };
  },
};

// ─── Low stock and stock reports (#368 part 6) ───────────────

const lowStockTool: McpTool = {
  name: "low_stock",
  title: "Low stock",
  description:
    "Variants at or below their reorder point (or the store's low-stock line when none is set), furthest under first, with what is coming in and a suggested qty to order (the reorder qty when set).",
  inputSchema: obj({ limit: { ...limitProp, maximum: 200 } }),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const limit = int(args, "limit", { min: 1, max: 200, fallback: 20 })!;
    const low = await loadLowStock(ctx.d1, { locale: "en", limit });
    const items = low.rows.map((r) => ({
      sku: r.sku,
      variant_id: r.variantId,
      title: r.variantTitle
        ? `${r.productTitle} · ${r.variantTitle}`
        : r.productTitle,
      available: r.available,
      incoming: r.incoming,
      reorder_point: r.reorderPoint,
      reorder_qty: r.reorderQty,
      effective_reorder_point: r.point,
      suggested_qty: r.suggestedQty,
    }));
    return {
      text:
        (items
          .map(
            (i) =>
              `- ${i.title}${i.sku ? ` (${i.sku})` : ""}: ${i.available} available, reorder at ${i.effective_reorder_point}${i.incoming ? `, ${i.incoming} coming` : ""} → order ${i.suggested_qty}`,
          )
          .join("\n") || "Nothing is low on stock.") +
        (low.total > items.length
          ? `\n…and ${low.total - items.length} more.`
          : ""),
      structured: { total: low.total, items },
    };
  },
};

const inventoryValueTool: McpTool = {
  name: "inventory_value",
  title: "Inventory value",
  description:
    "What stock on hand is worth (on hand × cost per item), grouped by location or by vendor, with totals. Items without a cost count as ฿0 and are counted separately.",
  inputSchema: obj({
    by: { type: "string", enum: ["location", "vendor"], default: "location" },
    location: {
      type: "string",
      maxLength: 64,
      description: "Vendor view only: one location id.",
    },
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const by = oneOf(args, "by", ["location", "vendor"] as const, "location")!;
    const r = await buildInventoryValue(ctx.d1, {
      by,
      location: str(args, "location", { max: 64 }) ?? null,
    });
    const costMethod = await getCostMethod(ctx.d1);
    return {
      text:
        `Total ${baht(r.totals.valueSatang)} for ${r.totals.units} units (${r.totals.items} items${r.totals.missingCost ? `, ${r.totals.missingCost} without a cost` : ""}). Cost method: ${costMethod === "last" ? "last cost" : "moving average"}.\n` +
        (r.rows
          .map(
            (g) =>
              `- ${g.label ?? "(no vendor)"}: ${baht(g.valueSatang)}, ${g.units} units`,
          )
          .join("\n") || "- no stock on hand"),
      structured: {
        by: r.by,
        location: r.location,
        cost_method: costMethod,
        groups: r.rows.map((g) => ({
          key: g.key,
          name: g.label,
          items: g.items,
          units: g.units,
          value_satang: g.valueSatang,
          items_without_cost: g.missingCost,
        })),
        totals: {
          items: r.totals.items,
          units: r.totals.units,
          value_satang: r.totals.valueSatang,
          items_without_cost: r.totals.missingCost,
        },
      },
    };
  },
};

const stockMovementReportTool: McpTool = {
  name: "stock_movement_report",
  title: "Stock movement report",
  description:
    "Stock movements across all items for a date range (Bangkok days; default the last 30), filtered by reason, location or SKU, newest first, with units in and out per reason. Paged: pass next_cursor back as cursor.",
  inputSchema: obj({
    from: { type: "string", description: "YYYY-MM-DD" },
    to: { type: "string", description: "YYYY-MM-DD" },
    reason: { type: "string", enum: [...MOVEMENT_REASONS] },
    location: { type: "string", maxLength: 64 },
    sku: { type: "string", maxLength: 64 },
    cursor: cursorProp,
    limit: limitProp,
  }),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx, args) {
    const sp = new URLSearchParams();
    for (const k of ["from", "to", "reason", "location", "sku"]) {
      const v = str(args, k, { max: 64 });
      if (v) sp.set(k, v);
    }
    const parsed = parseMovementFilters(sp);
    let variantId: string | null = null;
    if (parsed.sku) {
      variantId = (await variantIdForSku(ctx.d1, parsed.sku)) ?? null;
      if (!variantId)
        throw new ToolInputError(`no variant has SKU ${parsed.sku}`);
    }
    const f = { ...parsed, variantId };
    const limit = int(args, "limit", { min: 1, max: 50, fallback: 20 })!;
    const cursor = str(args, "cursor", { max: 200 }) ?? null;
    const [page, summary] = await Promise.all([
      listMovementReport(ctx.d1, f, { locale: "en", cursor, limit }),
      movementSummary(ctx.d1, f),
    ]);
    return {
      text:
        `${f.from} → ${f.to}: ${summary.totals.movements} movements, +${summary.totals.unitsIn} / -${summary.totals.unitsOut} units.\n` +
        (page.rows
          .map(
            (r) =>
              `- ${r.createdAt.slice(0, 16)} ${r.sku ?? r.variantId} ${r.delta > 0 ? "+" : ""}${r.delta} ${r.reason}${r.refLabel ? ` (${r.refLabel})` : ""}`,
          )
          .join("\n") || "- no movements") +
        (page.nextCursor ? "\nMore: pass next_cursor as cursor." : ""),
      structured: {
        from: f.from,
        to: f.to,
        summary: {
          movements: summary.totals.movements,
          units_in: summary.totals.unitsIn,
          units_out: summary.totals.unitsOut,
          by_reason: summary.rows.map((r) => ({
            reason: r.reason,
            movements: r.movements,
            units_in: r.unitsIn,
            units_out: r.unitsOut,
          })),
        },
        items: page.rows.map((r) => ({
          id: r.id,
          created_at: r.createdAt,
          sku: r.sku,
          variant_id: r.variantId,
          location: r.locationId,
          delta: r.delta,
          reason: r.reason,
          ref_type: r.refType,
          ref_id: r.refId,
          ref_label: r.refLabel,
          note: r.note,
        })),
        next_cursor: page.nextCursor,
      },
    };
  },
};

const getCostMethodTool: McpTool = {
  name: "get_cost_method",
  title: "Cost method",
  description:
    "How receiving a purchase order updates a variant's cost: average (moving average, the default) or last (the latest unit cost).",
  inputSchema: obj({}),
  annotations: READ,
  minRole: "admin",
  keyScope: "inventory:read",
  needsShop: true,
  async run(ctx) {
    const method = await getCostMethod(ctx.d1);
    return {
      text: `Cost method: ${method === "last" ? "last cost" : "moving average"}.`,
      structured: { method },
    };
  },
};

export const READ_TOOLS: McpTool[] = [
  siteInfo,
  search,
  fetchTool,
  listArticles,
  getArticle,
  listPages,
  getPage,
  listTaxonomy,
  listProducts,
  getProduct,
  getInventory,
  listStockMovements,
  listLocationsTool,
  listSuppliersTool,
  listPurchaseOrdersTool,
  getPurchaseOrderTool,
  listTransfersTool,
  getTransferTool,
  listStockCountsTool,
  getStockCountTool,
  lowStockTool,
  inventoryValueTool,
  stockMovementReportTool,
  getCostMethodTool,
  listOrders,
  getOrder,
  salesSummary,
];

/** All tools, extended by later modules (write tools). */
export const TOOLS: McpTool[] = [...READ_TOOLS, ...WRITE_TOOLS];

/** May this principal see/call this tool? (Shop enablement is checked separately.) */
export function toolAllowed(p: McpPrincipal, t: McpTool): boolean {
  if (!principalHasRole(p, t.minRole)) return false;
  if (p.via === "oauth") {
    return (
      t.annotations.readOnlyHint || (p.oauthScopes ?? []).includes("mcp:write")
    );
  }
  // An empty keyScope means "any valid key" (site_info only).
  return t.keyScope === "" || keyAllows(p.keyScopes ?? [], t.keyScope);
}

export { LOCALES };
