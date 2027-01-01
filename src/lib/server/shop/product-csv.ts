/**
 * Products CSV export and import (#365).
 *
 * Export: one record per active variant, the same columns the import
 * reads back, so "export, edit in a spreadsheet, import" round-trips.
 *
 * Import: rows are matched by SKU. A known SKU updates its price, cost
 * and stock; an unknown SKU creates a new draft product with one
 * variant. Blank cells leave the stored value alone. Every import is
 * planned first (`planProductImport`, read-only) and the operator sees
 * that plan before anything is written; `applyProductImport` re-plans
 * against the current data and writes only what the plan says.
 *
 * Stand-alone stock management is the default. While a connector owns
 * stock (Tonbab, `stockOwner()`), the stock column is skipped with a
 * note, exactly like the product editor refuses a manual adjustment;
 * fields product sync owns for a linked variant (price, cost, title)
 * are skipped the same way.
 */
import { atFulfilmentLocation } from "$plugins/shop/locations";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { logAudit } from "$lib/server/audit";
import { background } from "$lib/server/background";
import { stockOwner } from "$lib/server/connectors/tonbab";
import { productSyncInfo } from "$lib/server/connectors/product-sync/engine";
import { parseCsvRows } from "$lib/server/seo/redirects";
import { dispatchEvent } from "$lib/server/webhooks";
import type { ContentProvider } from "$lib/server/content/types";
import { notifyBackInStock } from "$plugins/shop/back-in-stock";
import {
  shopInventoryItems,
  shopInventoryLevels,
  shopProductLocalizations,
  shopProductOptionValues,
  shopProductOptions,
  shopProductVariantOptions,
  shopProductVariants,
  shopProducts,
} from "$plugins/shop/schema";
import { ShopService, ShopValidationError } from "$plugins/shop/service";
import { slugify } from "$lib/utils";
import { toCsv } from "$lib/shop/csv";

// ─── Export ─────────────────────────────────────────────────

export const PRODUCT_CSV_HEADER = [
  "handle",
  "title",
  "title_th",
  "variant",
  "sku",
  "status",
  "vendor",
  "type",
  "price",
  "cost",
  "stock",
] as const;

const baht = (satang: number | null | undefined) =>
  satang === null || satang === undefined ? null : (satang / 100).toFixed(2);

/** Whole catalogue as CSV text. Untracked stock exports blank. */
export async function exportProductsCsv(d1: D1Database): Promise<string> {
  const db = drizzle(d1);
  const [products, locs, variants, links, items, levels] = await Promise.all([
    db.select().from(shopProducts).all(),
    db
      .select({
        productId: shopProductLocalizations.productId,
        locale: shopProductLocalizations.locale,
        title: shopProductLocalizations.title,
      })
      .from(shopProductLocalizations)
      .all(),
    db
      .select()
      .from(shopProductVariants)
      .where(eq(shopProductVariants.status, "active"))
      .all(),
    db
      .select({
        variantId: shopProductVariantOptions.variantId,
        value: shopProductOptionValues.value,
        position: shopProductOptions.position,
      })
      .from(shopProductVariantOptions)
      .innerJoin(
        shopProductOptionValues,
        eq(shopProductOptionValues.id, shopProductVariantOptions.optionValueId),
      )
      .innerJoin(
        shopProductOptions,
        eq(shopProductOptions.id, shopProductOptionValues.optionId),
      )
      .all(),
    db.select().from(shopInventoryItems).all(),
    db
      .select()
      .from(shopInventoryLevels)
      .where(atFulfilmentLocation(shopInventoryLevels.locationId))
      .all(),
  ]);
  const title = new Map<string, { en?: string; th?: string }>();
  for (const l of locs) {
    const t = title.get(l.productId) ?? {};
    if (l.locale === "en" || l.locale === "th") t[l.locale] = l.title;
    title.set(l.productId, t);
  }
  const optionsBy = new Map<string, string[]>();
  for (const l of [...links].sort((a, b) => a.position - b.position)) {
    optionsBy.set(l.variantId, [
      ...(optionsBy.get(l.variantId) ?? []),
      l.value,
    ]);
  }
  const itemBy = new Map(items.map((i) => [i.variantId, i]));
  const levelBy = new Map(levels.map((l) => [l.itemId, l]));
  const variantsBy = new Map<string, typeof variants>();
  for (const v of variants) {
    variantsBy.set(v.productId, [...(variantsBy.get(v.productId) ?? []), v]);
  }

  const rows: (string | number | null)[][] = [];
  for (const p of [...products].sort((a, b) => a.slug.localeCompare(b.slug))) {
    const t = title.get(p.id) ?? {};
    const vs = [...(variantsBy.get(p.id) ?? [])].sort(
      (a, b) => a.position - b.position,
    );
    for (const v of vs) {
      const item = itemBy.get(v.id);
      const level = item ? levelBy.get(item.id) : undefined;
      rows.push([
        p.slug,
        t.en ?? "",
        t.th ?? "",
        (optionsBy.get(v.id) ?? []).join(" / "),
        v.sku ?? "",
        p.status,
        p.vendor ?? "",
        p.productType ?? "",
        baht(v.priceSatang),
        baht(item?.costSatang),
        item?.tracked ? (level?.onHand ?? 0) : null,
      ]);
    }
  }
  return toCsv(PRODUCT_CSV_HEADER, rows);
}

// ─── Parse ──────────────────────────────────────────────────

export const IMPORT_MAX_ROWS = 1000;
export const IMPORT_MAX_BYTES = 1_000_000;

export type ImportField =
  "sku" | "title" | "title_th" | "price" | "cost" | "stock";

/**
 * Header names, lower-cased. Our own export plus the names a Shopify
 * product export uses, so a store moving over can import that file.
 */
const HEADER_ALIASES: Record<string, ImportField> = {
  sku: "sku",
  "variant sku": "sku",
  title: "title",
  title_en: "title",
  title_th: "title_th",
  price: "price",
  "variant price": "price",
  cost: "cost",
  "cost per item": "cost",
  stock: "stock",
  "on hand": "stock",
  on_hand: "stock",
  "variant inventory qty": "stock",
  "inventory quantity": "stock",
};

export type RowError =
  "sku_missing" | "bad_price" | "bad_cost" | "bad_stock" | "duplicate_sku";

export type ParsedRow = {
  /** 1-based line in the file, header included, for messages. */
  line: number;
  sku: string;
  title: string | null;
  titleTh: string | null;
  priceSatang: number | null;
  costSatang: number | null;
  stock: number | null;
  error: RowError | null;
};

export type ParseResult =
  | { ok: true; rows: ParsedRow[]; columns: ImportField[] }
  | {
      ok: false;
      error: "empty" | "no_sku_column" | "too_many_rows" | "too_large";
    };

/** "1,290.50", "฿1290", "1290" → satang. Null for blank, NaN for junk. */
export function parseMoneyCell(raw: string): number | null {
  const s = raw.replace(/[฿,\s]|THB/gi, "");
  if (s === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return Number.NaN;
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

function parseStockCell(raw: string): number | null {
  const s = raw.replace(/[,\s]/g, "");
  if (s === "") return null;
  if (!/^\d+$/.test(s)) return Number.NaN;
  const n = Number(s);
  return n > 1_000_000_000 ? Number.NaN : n;
}

export function parseProductCsv(text: string): ParseResult {
  if (text.length > IMPORT_MAX_BYTES) return { ok: false, error: "too_large" };
  const table = parseCsvRows(text);
  if (table.length === 0) return { ok: false, error: "empty" };
  const index = new Map<ImportField, number>();
  table[0].forEach((h, i) => {
    const field = HEADER_ALIASES[h.trim().toLowerCase()];
    if (field && !index.has(field)) index.set(field, i);
  });
  if (!index.has("sku")) return { ok: false, error: "no_sku_column" };
  const body = table.slice(1);
  if (body.length > IMPORT_MAX_ROWS)
    return { ok: false, error: "too_many_rows" };

  const cell = (r: string[], f: ImportField) => {
    const i = index.get(f);
    return i === undefined ? "" : (r[i] ?? "").trim();
  };
  const seen = new Set<string>();
  const rows = body.map((r, i): ParsedRow => {
    const sku = cell(r, "sku");
    const price = parseMoneyCell(cell(r, "price"));
    const cost = parseMoneyCell(cell(r, "cost"));
    const stock = parseStockCell(cell(r, "stock"));
    let error: RowError | null = null;
    if (!sku) error = "sku_missing";
    else if (seen.has(sku.toLowerCase())) error = "duplicate_sku";
    else if (Number.isNaN(price) || price === 0) error = "bad_price";
    else if (Number.isNaN(cost)) error = "bad_cost";
    else if (Number.isNaN(stock)) error = "bad_stock";
    if (sku) seen.add(sku.toLowerCase());
    return {
      line: i + 2,
      sku,
      title: cell(r, "title") || null,
      titleTh: cell(r, "title_th") || null,
      priceSatang: error ? null : price,
      costSatang: error ? null : cost,
      stock: error ? null : stock,
      error,
    };
  });
  return { ok: true, rows, columns: [...index.keys()] };
}

// ─── Plan ───────────────────────────────────────────────────

export type PlanError =
  | RowError
  | "new_needs_title"
  | "new_needs_price"
  | "title_not_ascii"
  | "handle_taken";

export type PlanNote =
  | "stock_owned"
  | "stock_untracked"
  | "price_locked"
  | "cost_locked"
  | "title_ignored";

export type PlanChange = {
  field: "price" | "cost" | "stock";
  from: number | null;
  to: number;
};

export type PlanRow = {
  line: number;
  sku: string;
  kind: "create" | "update" | "unchanged" | "error";
  /** Product title as stored (update) or as it will be created. */
  title: string;
  changes: PlanChange[];
  notes: PlanNote[];
  error: PlanError | null;
  /** Internal, for apply. Not sent to the page. */
  variantId?: string;
  productId?: string;
  create?: {
    title: string;
    titleTh: string | null;
    priceSatang: number;
    costSatang: number | null;
    stock: number;
  };
};

export type ImportPlan = {
  rows: PlanRow[];
  counts: Record<PlanRow["kind"], number>;
  /** Connector that owns stock, when one does (stock column skipped). */
  stockOwner: string | null;
};

type Existing = {
  variantId: string;
  productId: string;
  sku: string;
  priceSatang: number;
  tracked: boolean;
  costSatang: number | null;
  onHand: number;
  title: string;
};

/** D1 caps bound parameters per statement; stay well under it. */
const IN_CHUNK = 80;

async function loadExisting(
  d1: D1Database,
  skus: string[],
): Promise<Map<string, Existing>> {
  const db = drizzle(d1);
  const out = new Map<string, Existing>();
  for (let i = 0; i < skus.length; i += IN_CHUNK) {
    const part = skus.slice(i, i + IN_CHUNK);
    const rows = await db
      .select({
        variantId: shopProductVariants.id,
        productId: shopProductVariants.productId,
        sku: shopProductVariants.sku,
        priceSatang: shopProductVariants.priceSatang,
        tracked: shopInventoryItems.tracked,
        costSatang: shopInventoryItems.costSatang,
        onHand: shopInventoryLevels.onHand,
        title: shopProductLocalizations.title,
      })
      .from(shopProductVariants)
      .leftJoin(
        shopInventoryItems,
        eq(shopInventoryItems.variantId, shopProductVariants.id),
      )
      .leftJoin(
        shopInventoryLevels,
        and(
          eq(shopInventoryLevels.itemId, shopInventoryItems.id),
          atFulfilmentLocation(shopInventoryLevels.locationId),
        ),
      )
      .leftJoin(
        shopProductLocalizations,
        and(
          eq(shopProductLocalizations.productId, shopProductVariants.productId),
          eq(shopProductLocalizations.locale, "en"),
        ),
      )
      .where(inArray(shopProductVariants.sku, part))
      .all();
    for (const r of rows) {
      if (!r.sku) continue;
      out.set(r.sku.toLowerCase(), {
        variantId: r.variantId,
        productId: r.productId,
        sku: r.sku,
        priceSatang: r.priceSatang,
        tracked: Boolean(r.tracked),
        costSatang: r.costSatang ?? null,
        onHand: r.onHand ?? 0,
        title: r.title ?? r.sku,
      });
    }
  }
  return out;
}

async function takenSlugs(
  d1: D1Database,
  slugs: string[],
): Promise<Set<string>> {
  const db = drizzle(d1);
  const out = new Set<string>();
  for (let i = 0; i < slugs.length; i += IN_CHUNK) {
    const rows = await db
      .select({ slug: shopProducts.slug })
      .from(shopProducts)
      .where(inArray(shopProducts.slug, slugs.slice(i, i + IN_CHUNK)))
      .all();
    for (const r of rows) out.add(r.slug);
  }
  return out;
}

/** Read-only: what an import of these rows would do right now. */
export async function planProductImport(
  d1: D1Database,
  parsed: ParsedRow[],
): Promise<ImportPlan> {
  const skus = [...new Set(parsed.filter((r) => r.sku).map((r) => r.sku))];
  const existing = await loadExisting(d1, skus);
  const owner = await stockOwner(d1);

  // Fields product sync owns, per linked product (only those touched).
  const lockCache = new Map<
    string,
    { locked: Set<string>; variants: Set<string> }
  >();
  async function locksFor(productId: string) {
    let hit = lockCache.get(productId);
    if (!hit) {
      const info = await productSyncInfo(d1, productId);
      hit = {
        locked: new Set(info.lockedFields),
        variants: new Set(info.linkedVariantIds),
      };
      lockCache.set(productId, hit);
    }
    return hit;
  }

  const newSlugs = parsed
    .filter((r) => !r.error && !existing.has(r.sku.toLowerCase()) && r.title)
    .map((r) => slugify(r.title!))
    .filter(Boolean);
  const taken = await takenSlugs(d1, [...new Set(newSlugs)]);
  const slugsInFile = new Set<string>();

  const rows: PlanRow[] = [];
  for (const r of parsed) {
    const base = {
      line: r.line,
      sku: r.sku,
      changes: [],
      notes: [] as PlanNote[],
    };
    if (r.error) {
      rows.push({
        ...base,
        kind: "error",
        title: r.title ?? "",
        error: r.error,
      });
      continue;
    }
    const ex = existing.get(r.sku.toLowerCase());
    if (ex) {
      const { locked, variants } = await locksFor(ex.productId);
      const synced = variants.has(ex.variantId);
      const changes: PlanChange[] = [];
      const notes: PlanNote[] = [];
      if (r.priceSatang !== null && r.priceSatang !== ex.priceSatang) {
        if (synced && locked.has("price")) notes.push("price_locked");
        else
          changes.push({
            field: "price",
            from: ex.priceSatang,
            to: r.priceSatang,
          });
      }
      if (r.costSatang !== null && r.costSatang !== ex.costSatang) {
        if (synced && locked.has("cost")) notes.push("cost_locked");
        else
          changes.push({
            field: "cost",
            from: ex.costSatang,
            to: r.costSatang,
          });
      }
      if (r.stock !== null && r.stock !== ex.onHand) {
        if (owner) notes.push("stock_owned");
        else if (!ex.tracked) notes.push("stock_untracked");
        else changes.push({ field: "stock", from: ex.onHand, to: r.stock });
      }
      // Titles belong to the product, not the variant row: a CSV line
      // per variant must not rename a product several times over.
      if (r.title && r.title !== ex.title) notes.push("title_ignored");
      rows.push({
        ...base,
        kind: changes.length ? "update" : "unchanged",
        title: ex.title,
        changes,
        notes,
        error: null,
        variantId: ex.variantId,
        productId: ex.productId,
      });
      continue;
    }
    // New SKU → new draft product.
    let error: PlanError | null = null;
    const slug = r.title ? slugify(r.title) : "";
    if (!r.title) error = "new_needs_title";
    else if (r.priceSatang === null) error = "new_needs_price";
    else if (!slug) error = "title_not_ascii";
    else if (taken.has(slug) || slugsInFile.has(slug)) error = "handle_taken";
    if (error) {
      rows.push({ ...base, kind: "error", title: r.title ?? "", error });
      continue;
    }
    slugsInFile.add(slug);
    const notes: PlanNote[] = [];
    let stock = r.stock ?? 0;
    if (stock > 0 && owner) {
      notes.push("stock_owned");
      stock = 0;
    }
    rows.push({
      ...base,
      kind: "create",
      title: r.title!,
      notes,
      error: null,
      create: {
        title: r.title!,
        titleTh: r.titleTh,
        priceSatang: r.priceSatang!,
        costSatang: r.costSatang,
        stock,
      },
    });
  }
  const counts = { create: 0, update: 0, unchanged: 0, error: 0 };
  for (const row of rows) counts[row.kind] += 1;
  return { rows, counts, stockOwner: owner?.name ?? null };
}

/** The plan without the ids apply needs; what the page renders. */
export function publicPlan(plan: ImportPlan) {
  return {
    ...plan,
    rows: plan.rows.map(
      ({ line, sku, kind, title, changes, notes, error }) => ({
        line,
        sku,
        kind,
        title,
        changes,
        notes,
        error,
      }),
    ),
  };
}

// ─── Apply ──────────────────────────────────────────────────

export type ApplyResult = {
  created: number;
  updated: number;
  failed: Array<{ line: number; sku: string; message: string }>;
};

type ApplyDeps = {
  env: NonNullable<App.Platform["env"]>;
  platform: App.Platform | undefined;
  content: ContentProvider;
  userId: string;
};

/**
 * Write a plan. Rows land one by one (D1 has no cross-statement
 * transaction); a failing row is reported and the rest carry on.
 */
export async function applyProductImport(
  deps: ApplyDeps,
  plan: ImportPlan,
): Promise<ApplyResult> {
  const { env, platform, userId } = deps;
  const svc = new ShopService(env.DB);
  const result: ApplyResult = { created: 0, updated: 0, failed: [] };

  for (const row of plan.rows) {
    try {
      if (row.kind === "create" && row.create) {
        const c = row.create;
        const productId = await svc.createProduct({
          status: "draft",
          localizations: {
            en: { title: c.title },
            ...(c.titleTh ? { th: { title: c.titleTh } } : {}),
          },
          variants: [
            {
              sku: row.sku,
              priceSatang: c.priceSatang,
              costSatang: c.costSatang,
              initialOnHand: c.stock,
              optionValueIds: [],
            },
          ],
        });
        await logAudit(env.DB, userId, "product.created", productId, {
          title: c.title,
          variantCount: 1,
          via: "csv_import",
        });
        result.created += 1;
      } else if (row.kind === "update" && row.variantId && row.productId) {
        const variantId = row.variantId;
        for (const ch of row.changes) {
          if (ch.field === "price") {
            await svc.updateVariant(variantId, { priceSatang: ch.to });
          } else if (ch.field === "cost") {
            await svc.updateInventorySettings(variantId, { costSatang: ch.to });
          } else {
            const delta = ch.to - (ch.from ?? 0);
            const after = await svc.adjustInventory(variantId, delta, {
              reason: "count",
              refType: "import",
              note: "Product CSV import",
              actorId: userId,
            });
            await logAudit(env.DB, userId, "inventory.adjusted", variantId, {
              delta,
              productId: row.productId,
              newOnHand: after.onHand,
              via: "csv_import",
            });
            if (delta > 0) {
              background(platform, notifyBackInStock(env, env.DB, variantId));
            }
          }
        }
        await logAudit(env.DB, userId, "product.updated", row.productId, {
          via: "csv_import",
          sku: row.sku,
          changes: row.changes,
        });
        background(
          platform,
          dispatchEvent(deps.content, {
            event: "product.updated",
            payload: { id: row.productId, change: "variants" },
          }),
        );
        result.updated += 1;
      }
    } catch (err) {
      const message =
        err instanceof ShopValidationError || err instanceof Error
          ? err.message
          : String(err);
      result.failed.push({ line: row.line, sku: row.sku, message });
    }
  }
  return result;
}
