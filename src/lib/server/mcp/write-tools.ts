/**
 * MCP write tools.
 *
 * Safety model:
 *   - Each tool re-checks the same role the admin UI requires for the
 *     same action, against the user's role NOW.
 *   - Anything that is public-facing, touches stock or money, or emails a
 *     customer is two-step: called without `confirm`, the tool changes
 *     nothing and returns a preview plus a `confirm` token. The token is a
 *     hash of the exact change AND the current state, so it goes stale if
 *     the record changes in between (another admin edits the price, stock
 *     moves) and cannot be reused for a different change.
 *   - Drafts and internal notes are one-step: nothing a visitor or
 *     customer sees changes.
 *   - Successful writes are audit-logged by the protocol layer as
 *     `mcp.<tool>` with the acting user and client (`mcp:<client>`).
 *   - Refunds are deliberately not offered: they move real money through
 *     the payment provider and stay a human action in the admin.
 */
import { isAdjustReason } from "$plugins/shop/inventory-movements";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { canEditArticle } from "$lib/server/auth/permissions";
import { background } from "$lib/server/background";
import type {
  LocalizedContent,
  PageLocalizedContent,
} from "$lib/server/content/types";
import { slugify } from "$lib/utils";
import { dispatchEvent } from "$lib/server/webhooks";
import { ShopService, ShopValidationError } from "$plugins/shop/service";
import { OrderService } from "$plugins/shop/order-service";
import { shopProductVariants } from "$plugins/shop/schema";
import { CARRIERS } from "$plugins/shop/carriers";
import { sendShippedEmail } from "$plugins/shop/email";
import { notifyBackInStock } from "$plugins/shop/back-in-stock";
import { stockOwner } from "$lib/server/connectors/tonbab";
import { productSyncInfo } from "$lib/server/connectors/product-sync/engine";
import {
  movePurchaseOrder,
  receiveStock,
  remainingLines,
  savePurchaseOrder,
  type PoWriteError,
} from "$lib/server/shop/purchasing-admin";
import { getPurchaseOrder } from "$plugins/shop/purchase-orders";
import {
  applyCount,
  moveTransfer,
  saveCounts,
  saveTransfer,
  startStockCount,
  type CountWriteError,
  type TransferWriteError,
} from "$lib/server/shop/stock-ops-admin";
import { getTransfer } from "$plugins/shop/transfers";
import { getLocation } from "$plugins/shop/locations";
import {
  parseReorderValue,
  saveReorderSettings,
  type ReorderUpdate,
} from "$lib/server/shop/reorder";
import { saveCostMethod } from "$lib/server/shop/purchasing-admin";
import { getCostMethod } from "$plugins/shop/purchase-orders";
import { int, oneOf, str, ToolInputError } from "./args";
import { sha256Hex } from "./crypto";
import type { McpTool, ToolContext, ToolResult } from "./tools";

const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
} as const;

function obj(properties: Record<string, unknown>, required: string[] = []) {
  return { type: "object", properties, required, additionalProperties: false };
}

const confirmProp = {
  type: "string",
  description:
    "Leave out on the first call to get a preview. After the user approves the preview, call again with the same arguments and confirm set to the token from the preview.",
};

const locContentProp = {
  type: "object",
  properties: {
    title: { type: "string", maxLength: 300 },
    excerpt: { type: "string", maxLength: 1000 },
    body: { type: "string", description: "Markdown", maxLength: 100000 },
    seo_title: { type: "string", maxLength: 300 },
    seo_description: { type: "string", maxLength: 500 },
  },
  additionalProperties: false,
};

function adminUrl(ctx: ToolContext, path: string) {
  return `${ctx.origin}/admin/${path}`;
}

/** Token binding a preview to the exact change and the state it was made against. */
export async function planToken(
  ctx: ToolContext,
  tool: string,
  parts: unknown,
): Promise<string> {
  return (
    await sha256Hex(JSON.stringify([tool, ctx.principal.credentialId, parts]))
  ).slice(0, 24);
}

async function twoStep(
  ctx: ToolContext,
  tool: string,
  args: Record<string, unknown>,
  state: unknown,
  preview: { text: string; structured: Record<string, unknown> },
  apply: () => Promise<ToolResult>,
): Promise<ToolResult> {
  const token = await planToken(ctx, tool, state);
  const given = str(args, "confirm", { max: 64 });
  if (!given) {
    return {
      text: `PREVIEW — nothing has changed yet.\n${preview.text}\n\nShow this to the user. If they approve, call ${tool} again with the same arguments and confirm: "${token}".`,
      structured: { ...preview.structured, preview: true, confirm: token },
    };
  }
  if (given !== token) {
    throw new ToolInputError(
      "confirm token does not match: the record changed or the arguments differ. Call again without confirm for a fresh preview.",
    );
  }
  return apply();
}

function requireUser(ctx: ToolContext) {
  const u = ctx.principal.user;
  if (!u) throw new ToolInputError("this tool needs a signed-in user");
  return u;
}

function readLoc(
  raw: unknown,
  key: string,
): Partial<LocalizedContent> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw))
    throw new ToolInputError(`"${key}" must be an object`);
  const r = raw as Record<string, unknown>;
  const out: Partial<LocalizedContent> = {};
  const s = (k: string, max: number) => str(r, k, { max });
  const title = s("title", 300);
  const excerpt = s("excerpt", 1000);
  const body = s("body", 100000);
  const seoTitle = s("seo_title", 300);
  const seoDescription = s("seo_description", 500);
  if (title !== undefined) out.title = title;
  if (excerpt !== undefined) out.excerpt = excerpt;
  if (body !== undefined) out.body = body;
  if (seoTitle !== undefined) out.seoTitle = seoTitle;
  if (seoDescription !== undefined) out.seoDescription = seoDescription;
  return out;
}

// ─── Articles ────────────────────────────────────────────────

const createArticleDraft: McpTool = {
  name: "create_article_draft",
  title: "Create article draft",
  description:
    "Create a blog article as a DRAFT (never published). English is required (the URL slug comes from the English title); Thai is optional. Returns the admin link for review.",
  inputSchema: obj(
    {
      en: { ...locContentProp, required: ["title"] },
      th: locContentProp,
      category_id: { type: "string" },
      tag_ids: { type: "array", items: { type: "string" }, maxItems: 20 },
    },
    ["en"],
  ),
  annotations: WRITE,
  minRole: "author",
  keyScope: "articles:write",
  async run(ctx, args) {
    const user = requireUser(ctx);
    const en = readLoc(args.en, "en");
    if (!en?.title) throw new ToolInputError('"en.title" is required');
    if (!slugify(en.title))
      throw new ToolInputError(
        "the English title must contain Latin letters or digits (it becomes the URL slug)",
      );
    const th = readLoc(args.th, "th");
    const tagIds = Array.isArray(args.tag_ids)
      ? args.tag_ids.filter((t): t is string => typeof t === "string")
      : undefined;
    const a = await ctx.content.createArticle({
      authorId: user.id,
      status: "draft",
      categoryId: str(args, "category_id", { max: 64 }),
      tagIds,
      localizations: {
        en: {
          title: en.title,
          excerpt: en.excerpt ?? "",
          body: en.body ?? "",
          seoTitle: en.seoTitle,
          seoDescription: en.seoDescription,
        },
        ...(th?.title
          ? {
              th: {
                title: th.title,
                excerpt: th.excerpt ?? "",
                body: th.body ?? "",
                seoTitle: th.seoTitle,
                seoDescription: th.seoDescription,
              },
            }
          : {}),
      },
    });
    const url = adminUrl(ctx, `articles/${a.id}`);
    return {
      text: `Draft created: "${en.title}" (slug ${a.slug}). Review it at ${url}`,
      structured: { id: a.id, slug: a.slug, status: a.status, admin_url: url },
    };
  },
};

const updateArticle: McpTool = {
  name: "update_article",
  title: "Update article",
  description:
    "Change an article's title, excerpt, body or SEO text in English and/or Thai. Only the fields you pass change. Does not publish; the slug never changes. Authors can edit only their own articles.",
  inputSchema: obj(
    { id: { type: "string" }, en: locContentProp, th: locContentProp },
    ["id"],
  ),
  annotations: { ...WRITE, idempotentHint: true },
  minRole: "author",
  keyScope: "articles:write",
  async run(ctx, args) {
    const user = requireUser(ctx);
    const id = str(args, "id", { required: true, max: 64 })!;
    const a = await ctx.content.getArticle(id);
    if (!a || !canEditArticle(user, a.authorId))
      throw new ToolInputError("not found");
    const localizations: Partial<Record<"en" | "th", LocalizedContent>> = {};
    for (const loc of ["en", "th"] as const) {
      const patch = readLoc(args[loc], loc);
      if (!patch || !Object.keys(patch).length) continue;
      const cur = a.localizations[loc];
      const merged = {
        title: patch.title ?? cur?.title ?? "",
        excerpt: patch.excerpt ?? cur?.excerpt ?? "",
        body: patch.body ?? cur?.body ?? "",
        seoTitle: patch.seoTitle ?? cur?.seoTitle,
        seoDescription: patch.seoDescription ?? cur?.seoDescription,
      };
      if (!merged.title)
        throw new ToolInputError(
          `"${loc}.title" is required for a new language`,
        );
      localizations[loc] = merged;
    }
    if (!Object.keys(localizations).length)
      throw new ToolInputError('pass "en" and/or "th" with fields to change');
    await ctx.content.updateArticle(id, { localizations, actorId: user.id });
    const url = adminUrl(ctx, `articles/${id}`);
    return {
      text: `Updated ${Object.keys(localizations).join(" + ")} of "${a.localizations.en?.title ?? id}" [${a.status}]. ${url}`,
      structured: {
        id,
        status: a.status,
        changed: Object.keys(localizations),
        admin_url: url,
      },
    };
  },
};

function publishTool(publish: boolean): McpTool {
  const name = publish ? "publish_article" : "unpublish_article";
  return {
    name,
    title: publish ? "Publish article" : "Unpublish article",
    description: publish
      ? "Make an article public on the website. Two steps: the first call returns a preview and a confirm token; call again with confirm after the user agrees."
      : "Take a published article off the website (back to draft). Two steps, like publish_article.",
    inputSchema: obj({ id: { type: "string" }, confirm: confirmProp }, ["id"]),
    annotations: {
      ...WRITE,
      destructiveHint: !publish,
      openWorldHint: publish,
    },
    minRole: "editor",
    keyScope: "articles:write",
    async run(ctx, args) {
      const user = requireUser(ctx);
      const id = str(args, "id", { required: true, max: 64 })!;
      const a = await ctx.content.getArticle(id);
      if (!a) throw new ToolInputError("not found");
      const target = publish ? "published" : "draft";
      if (a.status === target)
        return {
          text: `Already ${target}.`,
          structured: { id, status: a.status },
        };
      if (publish && !a.localizations.en?.body?.trim())
        throw new ToolInputError(
          "the English body is empty; add content first",
        );
      const settings = await ctx.content.getSettings();
      const publicUrl = `${ctx.origin}/${settings.defaultLocale}/blog/${a.slug}`;
      const title = a.localizations.en?.title ?? a.slug;
      return twoStep(
        ctx,
        name,
        args,
        [id, a.status, a.updatedAt],
        {
          text: `${publish ? "Publish" : "Unpublish"} "${title}" (now ${a.status}). Languages: ${Object.keys(a.localizations).join(", ")}. URL: ${publicUrl}`,
          structured: { id, title, from: a.status, to: target, url: publicUrl },
        },
        async () => {
          await ctx.content.updateArticle(id, {
            status: target,
            ...(publish && !a.publishedAt
              ? { publishedAt: new Date().toISOString() }
              : {}),
            actorId: user.id,
          });
          return {
            text: `${publish ? "Published" : "Unpublished"} "${title}". ${publish ? publicUrl : ""}`.trim(),
            structured: { id, status: target, url: publicUrl },
          };
        },
      );
    },
  };
}

// ─── Pages ───────────────────────────────────────────────────

const createPageDraft: McpTool = {
  name: "create_page_draft",
  title: "Create page draft",
  description:
    "Create a static page (About, FAQ, …) as a DRAFT. English title is required; Thai optional. Body is markdown.",
  inputSchema: obj(
    {
      en: {
        type: "object",
        properties: { title: { type: "string" }, body: { type: "string" } },
        required: ["title"],
        additionalProperties: false,
      },
      th: {
        type: "object",
        properties: { title: { type: "string" }, body: { type: "string" } },
        additionalProperties: false,
      },
      parent_id: { type: "string" },
    },
    ["en"],
  ),
  annotations: WRITE,
  minRole: "editor",
  keyScope: "pages:write",
  async run(ctx, args) {
    const user = requireUser(ctx);
    const en = readLoc(args.en, "en");
    if (!en?.title || !slugify(en.title))
      throw new ToolInputError(
        '"en.title" is required and must contain Latin letters or digits',
      );
    const th = readLoc(args.th, "th");
    const loc = (l: Partial<LocalizedContent>): PageLocalizedContent => ({
      title: l.title ?? "",
      body: l.body ?? "",
    });
    const p = await ctx.content.createPage({
      authorId: user.id,
      status: "draft",
      parentId: str(args, "parent_id", { max: 64 }) ?? null,
      localizations: { en: loc(en), ...(th?.title ? { th: loc(th) } : {}) },
    });
    const url = adminUrl(ctx, `pages/${p.id}`);
    return {
      text: `Draft page created: "${en.title}" (slug ${p.slug}). Review it at ${url}`,
      structured: { id: p.id, slug: p.slug, status: p.status, admin_url: url },
    };
  },
};

const updatePage: McpTool = {
  name: "update_page",
  title: "Update page",
  description:
    "Change a page's title or body in English and/or Thai. Only the fields you pass change. If the page is published, changes are live immediately, so this is two-step for published pages.",
  inputSchema: obj(
    {
      id: { type: "string" },
      en: {
        type: "object",
        properties: { title: { type: "string" }, body: { type: "string" } },
        additionalProperties: false,
      },
      th: {
        type: "object",
        properties: { title: { type: "string" }, body: { type: "string" } },
        additionalProperties: false,
      },
      confirm: confirmProp,
    },
    ["id"],
  ),
  annotations: { ...WRITE, idempotentHint: true },
  minRole: "editor",
  keyScope: "pages:write",
  async run(ctx, args) {
    const id = str(args, "id", { required: true, max: 64 })!;
    const p = await ctx.content.getPage(id);
    if (!p) throw new ToolInputError("not found");
    const localizations: Partial<Record<"en" | "th", PageLocalizedContent>> =
      {};
    for (const loc of ["en", "th"] as const) {
      const patch = readLoc(args[loc], loc);
      if (!patch || !Object.keys(patch).length) continue;
      const cur = p.localizations[loc];
      const title = patch.title ?? cur?.title ?? "";
      if (!title)
        throw new ToolInputError(
          `"${loc}.title" is required for a new language`,
        );
      localizations[loc] = {
        ...cur,
        title,
        body: patch.body ?? cur?.body ?? "",
      };
    }
    if (!Object.keys(localizations).length)
      throw new ToolInputError('pass "en" and/or "th" with fields to change');
    const apply = async (): Promise<ToolResult> => {
      await ctx.content.updatePage(id, { localizations });
      return {
        text: `Updated ${Object.keys(localizations).join(" + ")} of page "${p.localizations.en?.title ?? p.slug}" [${p.status}].`,
        structured: {
          id,
          status: p.status,
          changed: Object.keys(localizations),
        },
      };
    };
    if (p.status !== "published") return apply();
    return twoStep(
      ctx,
      "update_page",
      args,
      [id, p.updatedAt, localizations],
      {
        text: `Page "${p.localizations.en?.title ?? p.slug}" is LIVE; these changes go public immediately: ${Object.keys(localizations).join(" + ")}.`,
        structured: {
          id,
          status: p.status,
          changed: Object.keys(localizations),
        },
      },
      apply,
    );
  },
};

// ─── Shop ────────────────────────────────────────────────────

async function findVariant(ctx: ToolContext, args: Record<string, unknown>) {
  const variantId = str(args, "variant_id", { max: 64 });
  const sku = str(args, "sku", { max: 100 });
  if (!variantId && !sku)
    throw new ToolInputError('pass "variant_id" or "sku"');
  const db = drizzle(ctx.d1);
  const v = await db
    .select()
    .from(shopProductVariants)
    .where(
      variantId
        ? eq(shopProductVariants.id, variantId)
        : eq(shopProductVariants.sku, sku!),
    )
    .get();
  if (!v) throw new ToolInputError("no such variant");
  const product = await new ShopService(ctx.d1).getProduct(v.productId);
  const full = product?.variants.find((x) => x.id === v.id);
  return { v, product, full };
}

const adjustInventory: McpTool = {
  name: "adjust_inventory",
  title: "Adjust stock",
  description:
    "Change on-hand stock for one variant, by a delta (+10 received, -2 damaged) or to an exact count (set_on_hand). Two steps: preview, then confirm.",
  inputSchema: obj({
    variant_id: { type: "string" },
    sku: { type: "string" },
    delta: { type: "integer", minimum: -100000, maximum: 100000 },
    set_on_hand: { type: "integer", minimum: 0, maximum: 1000000 },
    reason: {
      type: "string",
      maxLength: 200,
      description:
        "A reason code (adjust_received, adjust_correction, adjust_damaged, adjust_theft, adjust_lost, count) or a short note.",
    },
    confirm: confirmProp,
  }),
  annotations: WRITE,
  minRole: "editor",
  keyScope: "inventory:write",
  needsShop: true,
  async run(ctx, args) {
    const { v, full } = await findVariant(ctx, args);
    if (!full?.inventory)
      throw new ToolInputError("this variant does not track stock");
    // Same rule as the admin editor and the Admin API: while a paired
    // connector owns stock, SKU'd variants are changed there, not here.
    const owner = v.sku ? await stockOwner(ctx.d1) : null;
    if (owner)
      throw new ToolInputError(
        `stock for ${v.sku} is managed in ${owner.name}; change it there`,
      );
    const delta = int(args, "delta", { min: -100000, max: 100000 });
    const setTo = int(args, "set_on_hand", { min: 0, max: 1000000 });
    if ((delta === undefined) === (setTo === undefined))
      throw new ToolInputError('pass exactly one of "delta" or "set_on_hand"');
    const change = setTo !== undefined ? setTo - full.inventory.onHand : delta!;
    if (change === 0)
      return {
        text: "No change needed.",
        structured: { variant_id: v.id, on_hand: full.inventory.onHand },
      };
    const next = full.inventory.onHand + change;
    if (next < 0)
      throw new ToolInputError(
        `stock cannot go below 0 (on hand ${full.inventory.onHand})`,
      );
    const label = `${v.titleCached ?? v.id}${v.sku ? ` (${v.sku})` : ""}`;
    return twoStep(
      ctx,
      "adjust_inventory",
      args,
      [v.id, full.inventory.onHand, change],
      {
        text: `${label}: on hand ${full.inventory.onHand} → ${next} (${change > 0 ? "+" : ""}${change}). Reserved ${full.inventory.reserved}.`,
        structured: {
          variant_id: v.id,
          sku: v.sku,
          from: full.inventory.onHand,
          to: next,
          change,
        },
      },
      async () => {
        try {
          const reasonText = str(args, "reason", { max: 200 }) ?? null;
          const r = await new ShopService(ctx.d1).adjustInventory(
            v.id,
            change,
            {
              // A known reason code is stored as the ledger reason; free
              // text becomes the note on a correction.
              reason: isAdjustReason(reasonText)
                ? reasonText
                : setTo !== undefined
                  ? "count"
                  : "adjust_correction",
              note: isAdjustReason(reasonText) ? null : reasonText,
              actorId: ctx.principal.user?.id ?? null,
            },
          );
          if (change > 0 && ctx.platform?.env) {
            background(
              ctx.platform,
              notifyBackInStock(ctx.platform.env, ctx.d1, v.id),
            );
          }
          return {
            text: `${label}: on hand is now ${r.onHand}.`,
            structured: {
              id: v.id,
              variant_id: v.id,
              on_hand: r.onHand,
              reserved: r.reserved,
              change,
              reason: str(args, "reason", { max: 200 }) ?? null,
            },
          };
        } catch (err) {
          if (err instanceof ShopValidationError)
            throw new ToolInputError(err.message);
          throw err;
        }
      },
    );
  },
};

const updateVariantPrice: McpTool = {
  name: "update_variant_price",
  title: "Change price",
  description:
    "Change one variant's price (and optionally its compare-at price). Amounts are in satang (฿1 = 100). Two steps: preview, then confirm.",
  inputSchema: obj(
    {
      variant_id: { type: "string" },
      sku: { type: "string" },
      price_satang: { type: "integer", minimum: 0, maximum: 100000000 },
      compare_at_satang: {
        type: ["integer", "null"],
        minimum: 0,
        maximum: 100000000,
      },
      confirm: confirmProp,
    },
    ["price_satang"],
  ),
  annotations: WRITE,
  minRole: "editor",
  keyScope: "products:write",
  needsShop: true,
  async run(ctx, args) {
    const { v } = await findVariant(ctx, args);
    const price = int(args, "price_satang", {
      required: true,
      min: 0,
      max: 100000000,
    })!;
    const compare =
      args.compare_at_satang === null
        ? null
        : int(args, "compare_at_satang", { min: 0, max: 100000000 });
    if (compare !== undefined && compare !== null && compare <= price)
      throw new ToolInputError(
        "compare_at_satang must be higher than price_satang (or null to clear it)",
      );
    // Product sync: when Tonbab owns the price of this variant, only the
    // compare-at price may change here (same rule as the admin editor).
    if (price !== v.priceSatang) {
      const sync = await productSyncInfo(ctx.d1, v.productId);
      if (
        sync.lockedFields.includes("price") &&
        sync.linkedVariantIds.includes(v.id)
      )
        throw new ToolInputError(
          "this variant's price is managed in Tonbab; change it there (compare_at_satang can still be changed here with the current price_satang)",
        );
    }
    const b = (s: number | null | undefined) =>
      s === null || s === undefined ? "none" : `฿${(s / 100).toFixed(2)}`;
    const pct = v.priceSatang
      ? Math.round(((price - v.priceSatang) / v.priceSatang) * 100)
      : null;
    const label = `${v.titleCached ?? v.id}${v.sku ? ` (${v.sku})` : ""}`;
    return twoStep(
      ctx,
      "update_variant_price",
      args,
      [v.id, v.priceSatang, v.compareAtSatang, price, compare],
      {
        text: `${label}: price ${b(v.priceSatang)} → ${b(price)}${pct !== null ? ` (${pct > 0 ? "+" : ""}${pct}%)` : ""}${compare !== undefined ? `; compare-at ${b(v.compareAtSatang)} → ${b(compare)}` : ""}.${pct !== null && Math.abs(pct) >= 50 ? " WARNING: change of 50% or more — double-check the amount (satang, not baht)." : ""}`,
        structured: {
          variant_id: v.id,
          sku: v.sku,
          from_satang: v.priceSatang,
          to_satang: price,
          change_percent: pct,
        },
      },
      async () => {
        try {
          await new ShopService(ctx.d1).updateVariant(v.id, {
            priceSatang: price,
            ...(compare !== undefined ? { compareAtSatang: compare } : {}),
          });
        } catch (err) {
          if (err instanceof ShopValidationError)
            throw new ToolInputError(err.message);
          throw err;
        }
        return {
          text: `${label}: price is now ${b(price)}.`,
          structured: { id: v.id, variant_id: v.id, price_satang: price },
        };
      },
    );
  },
};

async function findOrder(ctx: ToolContext, args: Record<string, unknown>) {
  const id = str(args, "order_id", { max: 64 });
  const number = str(args, "order_number", { max: 64 });
  if (!id && !number)
    throw new ToolInputError('pass "order_id" or "order_number"');
  const svc = new OrderService(ctx.d1);
  const o = id ? await svc.getOrder(id) : await svc.getOrderByNumber(number!);
  if (!o) throw new ToolInputError("order not found");
  return o;
}

const addOrderNote: McpTool = {
  name: "add_order_note",
  title: "Add order note",
  description:
    "Add an internal staff note to an order's timeline. Customers never see it.",
  inputSchema: obj(
    {
      order_id: { type: "string" },
      order_number: { type: "string" },
      message: { type: "string", maxLength: 2000 },
    },
    ["message"],
  ),
  annotations: WRITE,
  minRole: "admin",
  keyScope: "orders:write",
  needsShop: true,
  async run(ctx, args) {
    const o = await findOrder(ctx, args);
    const message = str(args, "message", { required: true, max: 2000 })!;
    try {
      await new OrderService(ctx.d1).addOrderNote({
        orderId: o.id,
        message: `${message}\n— via ${ctx.principal.clientName}`,
        actorEmail: ctx.principal.user?.email ?? null,
      });
    } catch (err) {
      if (err instanceof ShopValidationError)
        throw new ToolInputError(err.message);
      throw err;
    }
    return {
      text: `Note added to order ${o.orderNumber}.`,
      structured: { id: o.id, order_number: o.orderNumber },
    };
  },
};

const fulfillOrder: McpTool = {
  name: "fulfill_order",
  title: "Mark order shipped",
  description:
    "Mark a paid order as fulfilled (shipped), with optional carrier and tracking number. This emails the customer a shipping notice. Two steps: preview, then confirm.",
  inputSchema: obj({
    order_id: { type: "string" },
    order_number: { type: "string" },
    carrier: { type: "string", enum: CARRIERS.map((c) => c.id) },
    tracking_number: { type: "string", maxLength: 100 },
    confirm: confirmProp,
  }),
  annotations: { ...WRITE, openWorldHint: true },
  minRole: "admin",
  keyScope: "fulfillments:write",
  needsShop: true,
  async run(ctx, args) {
    const o = await findOrder(ctx, args);
    const carrier =
      oneOf(
        args,
        "carrier",
        CARRIERS.map((c) => c.id),
      ) ?? null;
    const tracking = str(args, "tracking_number", { max: 100 })?.trim() || null;
    if (
      o.financialStatus !== "paid" &&
      o.financialStatus !== "partially_refunded"
    )
      throw new ToolInputError(
        `order ${o.orderNumber} is not paid (${o.financialStatus})`,
      );
    if (o.fulfillmentStatus === "fulfilled")
      return {
        text: `Order ${o.orderNumber} is already fulfilled.`,
        structured: { id: o.id, fulfillment_status: o.fulfillmentStatus },
      };
    const items = o.items
      .map(
        (i) =>
          `${i.quantity}× ${i.titleSnapshot || i.skuSnapshot || i.variantId}`,
      )
      .join(", ");
    return twoStep(
      ctx,
      "fulfill_order",
      args,
      [o.id, o.fulfillmentStatus, o.updatedAt, carrier, tracking],
      {
        text: `Ship order ${o.orderNumber}: ${items}. Carrier: ${carrier ?? "none"}, tracking: ${tracking ?? "none"}. The customer will get a shipping email.`,
        structured: {
          id: o.id,
          order_number: o.orderNumber,
          carrier,
          tracking_number: tracking,
          item_count: o.items.length,
        },
      },
      async () => {
        const svc = new OrderService(ctx.d1, {
          emitEvent: (event, payload) =>
            background(
              ctx.platform ?? null,
              dispatchEvent(ctx.content, { event, payload }),
            ),
        });
        const f = await svc.markFulfilled(o.id, {
          carrier,
          trackingNumber: tracking,
          actorEmail: ctx.principal.user?.email ?? null,
        });
        if (!f) throw new ToolInputError("order is not in a fulfillable state");
        let emailed = false;
        const fresh = await svc.getOrder(o.id);
        if (fresh && ctx.platform?.env) {
          emailed = await sendShippedEmail(ctx.platform.env, fresh, f);
          if (emailed) await svc.markFulfillmentNotified(f.id);
        }
        return {
          text: `Order ${o.orderNumber} marked fulfilled.${emailed ? " Shipping email sent." : " No email was sent (email not configured)."}`,
          structured: {
            id: o.id,
            order_number: o.orderNumber,
            fulfillment_id: f.id,
            emailed,
          },
        };
      },
    );
  },
};

// ─── Purchase orders (#368 part 4) ───────────────────────────

const PO_ERROR_TEXT: Partial<Record<PoWriteError, string>> = {
  managed:
    "stock is managed in Tonbab while it is connected; purchasing is read-only here",
  unknown_variant: "a line names an unknown variant or SKU",
  not_tracked: "a line's variant does not track stock",
  bad_supplier: "no such supplier",
  bad_location: "location must be an active location id",
  supplier_required: "choose a supplier before ordering",
  over_receive: "that is more than is still to come on a line",
  bad_transition: "this purchase order cannot be received in its status",
  conflict: "the purchase order changed at the same time; try again",
};

function poError(e: PoWriteError): never {
  throw new ToolInputError(PO_ERROR_TEXT[e] ?? e.replace(/_/g, " "));
}

const createPurchaseOrderTool: McpTool = {
  name: "create_purchase_order",
  title: "Create purchase order",
  description:
    "Create a purchase order as a draft (nothing is sent and no stock moves). Lines name a variant by sku or variant_id, with qty and an optional unit_cost in baht. Pass ordered: true to also mark it as ordered (needs a supplier).",
  inputSchema: obj(
    {
      supplier_id: { type: "string", maxLength: 64 },
      location: { type: "string", maxLength: 64 },
      expected_at: { type: "string", description: "YYYY-MM-DD" },
      reference: { type: "string", maxLength: 120 },
      notes: { type: "string", maxLength: 2000 },
      ordered: { type: "boolean" },
      lines: {
        type: "array",
        maxItems: 200,
        items: {
          type: "object",
          properties: {
            sku: { type: "string" },
            variant_id: { type: "string" },
            qty: { type: "integer", minimum: 1, maximum: 1000000 },
            unit_cost: { type: "number", minimum: 0 },
          },
          required: ["qty"],
          additionalProperties: false,
        },
      },
    },
    ["lines"],
  ),
  annotations: WRITE,
  minRole: "admin",
  keyScope: "inventory:write",
  needsShop: true,
  async run(ctx, args) {
    const rawLines = Array.isArray(args.lines) ? args.lines : [];
    const lines: Array<Record<string, unknown>> = [];
    for (const l of rawLines as Array<Record<string, unknown>>) {
      let variantId = typeof l.variant_id === "string" ? l.variant_id : null;
      if (!variantId && typeof l.sku === "string") {
        const v = await drizzle(ctx.d1)
          .select({ id: shopProductVariants.id })
          .from(shopProductVariants)
          .where(eq(shopProductVariants.sku, l.sku.trim()))
          .get();
        if (!v) throw new ToolInputError(`no variant has SKU ${l.sku}`);
        variantId = v.id;
      }
      lines.push({ variantId, qty: l.qty, unitCost: l.unit_cost ?? null });
    }
    const deps = {
      d1: ctx.d1,
      actorId: ctx.principal.user?.id ?? null,
      via: "mcp" as const,
    };
    const res = await savePurchaseOrder(deps, null, {
      supplierId: args.supplier_id,
      locationId: args.location,
      expectedAt: args.expected_at,
      reference: args.reference,
      notes: args.notes,
      lines,
    });
    if (!res.ok) poError(res.error);
    let order = res.order;
    if (args.ordered === true) {
      const moved = await movePurchaseOrder(deps, order.id, "ordered");
      if (!moved.ok) poError(moved.error);
      order = moved.order;
    }
    return {
      text: `${order.number} saved as ${order.status}: ${order.lines.length} lines, ${order.unitsOrdered} units. ${adminUrl(ctx, `shop/purchase-orders/${order.id}`)}`,
      structured: {
        id: order.id,
        number: order.number,
        status: order.status,
        units_ordered: order.unitsOrdered,
        total_satang: order.totalSatang,
      },
    };
  },
};

const receivePurchaseOrderTool: McpTool = {
  name: "receive_purchase_order",
  title: "Receive purchase order",
  description:
    "Book stock in from an ordered purchase order, at its location. Pass all: true for everything still to come, or lines with sku (or variant_id) and qty. Two steps: preview, then confirm.",
  inputSchema: obj(
    {
      id: { type: "string", maxLength: 64 },
      all: { type: "boolean" },
      lines: {
        type: "array",
        maxItems: 200,
        items: {
          type: "object",
          properties: {
            sku: { type: "string" },
            variant_id: { type: "string" },
            qty: { type: "integer", minimum: 0, maximum: 1000000 },
          },
          required: ["qty"],
          additionalProperties: false,
        },
      },
      note: { type: "string", maxLength: 500 },
      confirm: confirmProp,
    },
    ["id"],
  ),
  annotations: WRITE,
  minRole: "admin",
  keyScope: "inventory:write",
  needsShop: true,
  async run(ctx, args) {
    const id = str(args, "id", { max: 64 })!;
    const po = await getPurchaseOrder(ctx.d1, id);
    if (!po) throw new ToolInputError("no such purchase order");
    let lines = remainingLines(po);
    if (args.all !== true) {
      if (!Array.isArray(args.lines) || args.lines.length === 0)
        throw new ToolInputError('pass all: true or "lines"');
      lines = (args.lines as Array<Record<string, unknown>>).map((l) => {
        const line = po.lines.find(
          (x) =>
            (typeof l.variant_id === "string" &&
              x.variantId === l.variant_id) ||
            (typeof l.sku === "string" && x.sku === l.sku),
        );
        if (!line) throw new ToolInputError("a line is not on this order");
        return { lineId: line.id, qty: Number(l.qty) };
      });
    }
    if (po.status !== "ordered" && po.status !== "partial")
      throw new ToolInputError(
        `${po.number} is ${po.status}; only an ordered purchase order can be received`,
      );
    const units = lines.reduce((a, l) => a + l.qty, 0);
    if (units <= 0) throw new ToolInputError("nothing to receive");
    const describe = lines
      .map((l) => {
        const line = po.lines.find((x) => x.id === l.lineId)!;
        return `- ${line.title}${line.sku ? ` (${line.sku})` : ""}: +${l.qty} (${line.qtyReceived + l.qty}/${line.qtyOrdered})`;
      })
      .join("\n");
    return twoStep(
      ctx,
      "receive_purchase_order",
      args,
      [po.id, po.status, po.unitsReceived, lines],
      {
        text: `${po.number}: receive ${units} units at ${po.locationName}.\n${describe}`,
        structured: { id: po.id, number: po.number, units, lines },
      },
      async () => {
        const res = await receiveStock(
          {
            d1: ctx.d1,
            actorId: ctx.principal.user?.id ?? null,
            via: "mcp",
            env: (ctx.platform?.env ?? { DB: ctx.d1 }) as App.Platform["env"],
            platform: ctx.platform,
            content: ctx.content,
          },
          po.id,
          lines,
          str(args, "note", { max: 500 }) ?? null,
        );
        if (!res.ok) poError(res.error);
        return {
          text: `${res.order.number}: received ${res.units} units. Status: ${res.order.status}.`,
          structured: {
            id: res.order.id,
            number: res.order.number,
            status: res.order.status,
            received_units: res.units,
          },
        };
      },
    );
  },
};

// ─── Transfers and stock counts (#368 part 5) ───────────────

const STOCK_OPS_ERROR_TEXT: Partial<
  Record<TransferWriteError | CountWriteError, string>
> = {
  managed:
    "stock is managed in Tonbab while it is connected; transfers and counts are read-only here",
  unknown_variant: "a line names an unknown variant or SKU",
  not_tracked: "a line's variant does not track stock",
  bad_location: "locations must be active location ids",
  same_location: "from and to must be different locations",
  short: "the source does not have enough available stock",
  bad_transition: "the transfer cannot do that in its current status",
  conflict: "it changed at the same time; try again",
  empty_scope: "no tracked items match",
};

function stockOpsError(e: TransferWriteError | CountWriteError): never {
  throw new ToolInputError(STOCK_OPS_ERROR_TEXT[e] ?? e.replace(/_/g, " "));
}

async function variantIdBySku(ctx: ToolContext, l: Record<string, unknown>) {
  if (typeof l.variant_id === "string") return l.variant_id;
  if (typeof l.sku !== "string")
    throw new ToolInputError("each line needs sku or variant_id");
  const v = await drizzle(ctx.d1)
    .select({ id: shopProductVariants.id })
    .from(shopProductVariants)
    .where(eq(shopProductVariants.sku, l.sku.trim()))
    .get();
  if (!v) throw new ToolInputError(`no variant has SKU ${l.sku}`);
  return v.id;
}

function moveDepsFor(ctx: ToolContext) {
  return {
    d1: ctx.d1,
    actorId: ctx.principal.user?.id ?? null,
    via: "mcp" as const,
    env: (ctx.platform?.env ?? { DB: ctx.d1 }) as App.Platform["env"],
    platform: ctx.platform,
    content: ctx.content,
  };
}

const createTransferTool: McpTool = {
  name: "create_transfer",
  title: "Create stock transfer",
  description:
    "Create a stock transfer between two locations as a draft (no stock moves). Lines name a variant by sku or variant_id with a qty. Ship it with move_transfer.",
  inputSchema: obj(
    {
      from: { type: "string", maxLength: 64, description: "location id" },
      to: { type: "string", maxLength: 64, description: "location id" },
      reference: { type: "string", maxLength: 120 },
      notes: { type: "string", maxLength: 2000 },
      lines: {
        type: "array",
        maxItems: 200,
        items: {
          type: "object",
          properties: {
            sku: { type: "string" },
            variant_id: { type: "string" },
            qty: { type: "integer", minimum: 1, maximum: 1000000 },
          },
          required: ["qty"],
          additionalProperties: false,
        },
      },
    },
    ["from", "to", "lines"],
  ),
  annotations: WRITE,
  minRole: "admin",
  keyScope: "inventory:write",
  needsShop: true,
  async run(ctx, args) {
    const rawLines = Array.isArray(args.lines) ? args.lines : [];
    const lines: Array<Record<string, unknown>> = [];
    for (const l of rawLines as Array<Record<string, unknown>>) {
      lines.push({ variantId: await variantIdBySku(ctx, l), qty: l.qty });
    }
    const res = await saveTransfer(
      { d1: ctx.d1, actorId: ctx.principal.user?.id ?? null, via: "mcp" },
      null,
      {
        fromLocationId: args.from,
        toLocationId: args.to,
        reference: args.reference,
        notes: args.notes,
        lines,
      },
    );
    if (!res.ok) stockOpsError(res.error);
    const t = res.transfer;
    return {
      text: `${t.number} saved as a draft: ${t.fromLocationName} → ${t.toLocationName}, ${t.lines.length} lines, ${t.units} units. ${adminUrl(ctx, `shop/transfers/${t.id}`)}`,
      structured: {
        id: t.id,
        number: t.number,
        status: t.status,
        units: t.units,
      },
    };
  },
};

const moveTransferTool: McpTool = {
  name: "move_transfer",
  title: "Ship, receive or cancel a transfer",
  description:
    "Move a stock transfer on: in_transit (ship: stock leaves the source), received (stock arrives at the destination) or cancelled (in transit: stock goes back to the source). Two steps: preview, then confirm.",
  inputSchema: obj(
    {
      id: { type: "string", maxLength: 64 },
      to: { type: "string", enum: ["in_transit", "received", "cancelled"] },
      note: { type: "string", maxLength: 500 },
      confirm: confirmProp,
    },
    ["id", "to"],
  ),
  annotations: WRITE,
  minRole: "admin",
  keyScope: "inventory:write",
  needsShop: true,
  async run(ctx, args) {
    const id = str(args, "id", { max: 64 })!;
    const to = oneOf(args, "to", [
      "in_transit",
      "received",
      "cancelled",
    ] as const);
    if (!to) throw new ToolInputError('pass "to"');
    const t = await getTransfer(ctx.d1, id);
    if (!t) throw new ToolInputError("no such transfer");
    const verb = {
      in_transit: `ship from ${t.fromLocationName}`,
      received: `receive at ${t.toLocationName}`,
      cancelled:
        t.status === "in_transit"
          ? `cancel and return to ${t.fromLocationName}`
          : "cancel (no stock moves)",
    }[to];
    const describe = t.lines
      .map(
        (l) =>
          `- ${l.title}${l.sku ? ` (${l.sku})` : ""}: ${l.qty}${to === "in_transit" ? ` (available ${l.availableAtSource})` : ""}`,
      )
      .join("\n");
    return twoStep(
      ctx,
      "move_transfer",
      args,
      [t.id, t.status, t.updatedAt, to],
      {
        text: `${t.number} (${t.status}): ${verb}, ${t.units} units.\n${describe}`,
        structured: { id: t.id, number: t.number, from: t.status, to },
      },
      async () => {
        const res = await moveTransfer(
          moveDepsFor(ctx),
          t.id,
          to,
          str(args, "note", { max: 500 }) ?? null,
        );
        if (!res.ok) {
          if (res.error === "short" && res.lines?.length)
            throw new ToolInputError(
              `the source does not have enough available stock for: ${res.lines.join(", ")}`,
            );
          stockOpsError(res.error);
        }
        return {
          text: `${res.transfer.number}: ${res.transfer.status}, ${res.units} units moved.`,
          structured: {
            id: res.transfer.id,
            number: res.transfer.number,
            status: res.transfer.status,
            moved_units: res.units,
          },
        };
      },
    );
  },
};

const recordStockCountTool: McpTool = {
  name: "record_stock_count",
  title: "Record a stock count",
  description:
    "Record what was counted at one location (lines by sku or variant_id with counted qty) and set on hand to it as count movements. Shows the variance first. Two steps: preview, then confirm.",
  inputSchema: obj(
    {
      location: { type: "string", maxLength: 64 },
      lines: {
        type: "array",
        minItems: 1,
        maxItems: 500,
        items: {
          type: "object",
          properties: {
            sku: { type: "string" },
            variant_id: { type: "string" },
            counted: { type: "integer", minimum: 0, maximum: 1000000 },
          },
          required: ["counted"],
          additionalProperties: false,
        },
      },
      note: { type: "string", maxLength: 500 },
      confirm: confirmProp,
    },
    ["location", "lines"],
  ),
  annotations: WRITE,
  minRole: "admin",
  keyScope: "inventory:write",
  needsShop: true,
  async run(ctx, args) {
    const locationId = str(args, "location", { max: 64 })!;
    const loc = await getLocation(ctx.d1, locationId);
    if (!loc || !loc.active)
      throw new ToolInputError("location must be an active location id");
    const counted = new Map<string, number>();
    for (const l of (Array.isArray(args.lines) ? args.lines : []) as Array<
      Record<string, unknown>
    >) {
      const n = Number(l.counted);
      if (!Number.isInteger(n) || n < 0)
        throw new ToolInputError("counted must be a whole number of 0 or more");
      counted.set(await variantIdBySku(ctx, l), n);
    }
    if (counted.size === 0) throw new ToolInputError('pass "lines"');
    const ids = [...counted.keys()];
    const now = await ctx.d1
      .prepare(
        `SELECT v.id, v.sku, COALESCE(l.on_hand, 0) AS onHand
         FROM shop_product_variants v
         LEFT JOIN shop_inventory_items i ON i.variant_id = v.id
         LEFT JOIN shop_inventory_levels l ON l.item_id = i.id AND l.location_id = ?1
         WHERE v.id IN (${ids.map((_, i) => `?${i + 2}`).join(", ")})`,
      )
      .bind(locationId, ...ids)
      .all<{ id: string; sku: string | null; onHand: number }>();
    const rows = now.results ?? [];
    const describe = rows
      .map((r) => {
        const c = counted.get(r.id)!;
        const d = c - r.onHand;
        return `- ${r.sku ?? r.id}: on hand ${r.onHand} → ${c}${d ? ` (${d > 0 ? "+" : ""}${d})` : " (no change)"}`;
      })
      .join("\n");
    return twoStep(
      ctx,
      "record_stock_count",
      args,
      [locationId, rows.map((r) => [r.id, r.onHand])],
      {
        text: `Stock count at ${loc.name}: ${rows.length} items.\n${describe}`,
        structured: {
          location: locationId,
          lines: rows.map((r) => ({
            variant_id: r.id,
            sku: r.sku,
            on_hand: r.onHand,
            counted: counted.get(r.id),
          })),
        },
      },
      async () => {
        const deps = moveDepsFor(ctx);
        const started = await startStockCount(deps, {
          locationId,
          scope: { kind: "variants", variantIds: ids },
          notes: "MCP",
        });
        if (!started.ok) stockOpsError(started.error);
        const saved = await saveCounts(
          deps,
          started.count.id,
          started.count.lines.map((l) => ({
            lineId: l.id,
            counted: counted.get(l.variantId) ?? null,
          })),
        );
        if (!saved.ok) stockOpsError(saved.error);
        const res = await applyCount(
          deps,
          started.count.id,
          str(args, "note", { max: 500 }) ?? null,
        );
        if (!res.ok) stockOpsError(res.error);
        return {
          text: `${res.count.number} applied at ${loc.name}: ${res.changed} items changed, ${res.units} units moved. ${adminUrl(ctx, `shop/stock-counts/${res.count.id}`)}`,
          structured: {
            id: res.count.id,
            number: res.count.number,
            status: res.count.status,
            changed_lines: res.changed,
            moved_units: res.units,
          },
        };
      },
    );
  },
};

// ─── Reorder points and cost method (#368 part 6) ────────────

const setReorderPointTool: McpTool = {
  name: "set_reorder_point",
  title: "Set reorder points",
  description:
    "Set the reorder point (low stock at or below it) and the optional reorder qty (what to order) for up to 100 variants, by sku or variant_id. null clears a value, so the store's low-stock line applies. Planning data only: no stock moves, so one step.",
  inputSchema: obj(
    {
      items: {
        type: "array",
        minItems: 1,
        maxItems: 100,
        items: {
          type: "object",
          properties: {
            sku: { type: "string" },
            variant_id: { type: "string" },
            reorder_point: {
              type: ["integer", "null"],
              minimum: 0,
              maximum: 1000000,
            },
            reorder_qty: {
              type: ["integer", "null"],
              minimum: 0,
              maximum: 1000000,
            },
          },
          additionalProperties: false,
        },
      },
    },
    ["items"],
  ),
  annotations: WRITE,
  minRole: "admin",
  keyScope: "inventory:write",
  needsShop: true,
  async run(ctx, args) {
    const raw = Array.isArray(args.items) ? args.items.slice(0, 100) : [];
    if (!raw.length)
      throw new ToolInputError('"items" must be a non-empty array');
    const updates: ReorderUpdate[] = [];
    for (const it of raw) {
      if (!it || typeof it !== "object")
        throw new ToolInputError("each item must be an object");
      const o = it as Record<string, unknown>;
      if (!("reorder_point" in o) && !("reorder_qty" in o))
        throw new ToolInputError(
          "each item needs reorder_point and/or reorder_qty",
        );
      const point = parseReorderValue(o.reorder_point);
      const qty = parseReorderValue(o.reorder_qty);
      if (!point.ok || !qty.ok)
        throw new ToolInputError(
          "reorder_point and reorder_qty must be whole numbers from 0 to 1000000, or null",
        );
      updates.push({
        variantId: await variantIdBySku(ctx, o),
        reorderPoint: point.value,
        reorderQty: qty.value,
      });
    }
    const res = await saveReorderSettings(
      { d1: ctx.d1, actorId: ctx.principal.user?.id ?? null, via: "mcp" },
      updates,
    );
    const text = res
      .map((r) =>
        r.ok
          ? `- ${r.sku ?? r.variantId}: reorder point ${r.reorderPoint ?? "store default"}${r.reorderQty !== null ? `, order ${r.reorderQty}` : ""}${r.changed ? "" : " (no change)"}`
          : `- ${r.variantId}: ${r.error === "managed" ? "stock is managed in Tonbab; change it there" : r.error === "not_found" ? "not tracked" : "bad value"}`,
      )
      .join("\n");
    return {
      text,
      structured: {
        updated: res.filter((r) => r.ok && r.changed).length,
        items: res.map((r) =>
          r.ok
            ? {
                variant_id: r.variantId,
                sku: r.sku,
                reorder_point: r.reorderPoint,
                reorder_qty: r.reorderQty,
                changed: r.changed,
              }
            : { variant_id: r.variantId, error: r.error },
        ),
      },
    };
  },
};

const setCostMethodTool: McpTool = {
  name: "set_cost_method",
  title: "Set cost method",
  description:
    "Choose how receiving a purchase order updates cost per item: average (moving average) or last (the latest unit cost). Changes future margins and inventory value, so two steps: preview, then confirm.",
  inputSchema: obj(
    {
      method: { type: "string", enum: ["average", "last"] },
      confirm: confirmProp,
    },
    ["method"],
  ),
  annotations: WRITE,
  minRole: "admin",
  keyScope: "inventory:write",
  needsShop: true,
  async run(ctx, args) {
    const method = oneOf(args, "method", ["average", "last"] as const)!;
    if (!method) throw new ToolInputError('"method" is required');
    const before = await getCostMethod(ctx.d1);
    const label = (m: string) =>
      m === "last" ? "last cost" : "moving average";
    if (before === method)
      return {
        text: `The cost method is already ${label(method)}.`,
        structured: { method, changed: false },
      };
    return twoStep(
      ctx,
      "set_cost_method",
      args,
      [before, method],
      {
        text: `Cost method: ${label(before)} → ${label(method)}. Applies to purchase orders received from now on; costs already stored stay.`,
        structured: { from: before, to: method },
      },
      async () => {
        const res = await saveCostMethod(
          {
            d1: ctx.d1,
            actorId: ctx.principal.user?.id ?? null,
            via: "mcp",
          },
          method,
        );
        if (!res.ok) throw new ToolInputError("bad method");
        return {
          text: `Cost method is now ${label(res.method)}.`,
          structured: {
            id: "shopCostMethod",
            method: res.method,
            changed: true,
          },
        };
      },
    );
  },
};

export const WRITE_TOOLS: McpTool[] = [
  createArticleDraft,
  updateArticle,
  publishTool(true),
  publishTool(false),
  createPageDraft,
  updatePage,
  adjustInventory,
  updateVariantPrice,
  addOrderNote,
  fulfillOrder,
  createPurchaseOrderTool,
  receivePurchaseOrderTool,
  createTransferTool,
  moveTransferTool,
  recordStockCountTool,
  setReorderPointTool,
  setCostMethodTool,
];
