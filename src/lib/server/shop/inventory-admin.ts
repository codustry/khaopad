/**
 * Products › Inventory (#368, part 2): the stock table, manual
 * adjustments with a reason, the per-variant history and the stock CSV.
 *
 * Every write goes through `applyMovement()`, so each one is a ledger
 * row. While Tonbab owns stock (`stockOwner()`), variants with a SKU
 * are read-only here, exactly like the product page and the Admin API.
 */
import { logAudit } from "$lib/server/audit";
import { background, type BackgroundPlatform } from "$lib/server/background";
import { stockOwner } from "$lib/server/connectors/tonbab";
import type { ContentProvider } from "$lib/server/content/types";
import { markVariantChanged } from "$lib/server/shop/cache-purge";
import { dispatchEvent } from "$lib/server/webhooks";
import { parseCsvRows } from "$lib/server/seo/redirects";
import { toCsv } from "$lib/shop/csv";
import { notifyBackInStock } from "$plugins/shop/back-in-stock";
import {
  ADJUST_REASONS,
  applyMovement,
  DEFAULT_LOCATION_ID,
  isAdjustReason,
  type AdjustReason,
  type MovementReason,
  type MovementRefType,
} from "$plugins/shop/inventory-movements";
import {
  fulfilmentLocationId,
  isActiveLocation,
  listLocations,
} from "$plugins/shop/locations";
import { incomingByLevel } from "$plugins/shop/purchase-orders";
import { inTransitByLevel } from "$plugins/shop/transfers";
import { LOW_STOCK_THRESHOLD } from "./admin-products";
import {
  effectivePoint,
  parseReorderValue,
  saveReorderSettings,
  type ReorderDeps,
  type ReorderUpdate,
} from "./reorder";

export { ADJUST_REASONS, LOW_STOCK_THRESHOLD };
export const INVENTORY_PAGE_SIZE = 50;
/** Safety cap on the in-memory table (same idea as the product index). */
export const INVENTORY_CAP = 10_000;
export const BULK_ADJUST_MAX = 100;
export const MAX_ADJUST_QTY = 1_000_000;
export const STOCK_CSV_MAX_BYTES = 1_000_000;
export const STOCK_CSV_MAX_ROWS = 5_000;
export const HISTORY_LIMIT = 100;

export type InventoryRow = {
  /** `variantId:locationId`, the table key. */
  key: string;
  variantId: string;
  productId: string;
  productTitle: string;
  /** Null when the product has one variant. */
  variantTitle: string | null;
  sku: string | null;
  vendor: string | null;
  locationId: string;
  locationName: string;
  onHand: number;
  /** Held for pending checkouts (Shopify "Committed"). */
  reserved: number;
  available: number;
  /**
   * Still to arrive at this location: open purchase orders plus
   * transfers in transit (#368 part 5).
   */
  incoming: number;
  imageMediaId: string | null;
  /** True while Tonbab owns this variant's stock. */
  managed: boolean;
  /** Per variant (0080). Null = the store's low-stock line applies. */
  reorderPoint: number | null;
  reorderQty: number | null;
  /** Available for this variant over every location. */
  variantAvailable: number;
  /** Incoming for this variant over every location. */
  variantIncoming: number;
};

export type InventoryQuery = {
  q: string;
  stock: "" | "low" | "out";
  location: string;
  vendor: string;
};

export function parseInventoryQuery(sp: URLSearchParams): InventoryQuery {
  const stock = sp.get("stock");
  return {
    q: (sp.get("q") ?? "").trim().slice(0, 100),
    stock: stock === "low" || stock === "out" ? stock : "",
    location: (sp.get("location") ?? "").slice(0, 64),
    vendor: (sp.get("vendor") ?? "").slice(0, 200),
  };
}

type RawRow = {
  variantId: string;
  productId: string;
  sku: string | null;
  variantTitle: string | null;
  vendor: string | null;
  titleLocal: string | null;
  titleEn: string | null;
  slug: string;
  locationId: string;
  locationName: string | null;
  onHand: number;
  reserved: number;
  variantMedia: string | null;
  productMedia: string | null;
  siblings: number;
  reorderPoint: number | null;
  reorderQty: number | null;
};

/**
 * Every tracked, active variant with a level, one row per location.
 * Archived products and variants are left out (nothing to sell).
 */
export async function loadInventoryRows(
  d1: D1Database,
  locale: string,
): Promise<InventoryRow[]> {
  const [owner, incoming, inTransit] = await Promise.all([
    stockOwner(d1),
    incomingByLevel(d1),
    inTransitByLevel(d1),
  ]);
  const res = await d1
    .prepare(
      `SELECT v.id AS variantId, v.product_id AS productId, v.sku,
              v.title_cached AS variantTitle, p.vendor, p.slug,
              lt.title AS titleLocal, le.title AS titleEn,
              l.location_id AS locationId, sl.name AS locationName,
              l.on_hand AS onHand, l.reserved,
              v.media_id AS variantMedia, p.featured_media_id AS productMedia,
              i.reorder_point AS reorderPoint, i.reorder_qty AS reorderQty,
              (SELECT COUNT(*) FROM shop_product_variants s
                WHERE s.product_id = v.product_id AND s.status = 'active') AS siblings
       FROM shop_inventory_levels l
       JOIN shop_inventory_items i ON i.id = l.item_id AND i.tracked = 1
       JOIN shop_product_variants v ON v.id = i.variant_id AND v.status = 'active'
       JOIN shop_products p ON p.id = v.product_id AND p.status <> 'archived'
       LEFT JOIN shop_product_localizations lt ON lt.product_id = p.id AND lt.locale = ?1
       LEFT JOIN shop_product_localizations le ON le.product_id = p.id AND le.locale = 'en'
       LEFT JOIN shop_locations sl ON sl.id = l.location_id
       ORDER BY COALESCE(lt.title, le.title, p.slug) COLLATE NOCASE, v.position, l.location_id
       LIMIT ?2`,
    )
    .bind(locale, INVENTORY_CAP)
    .all<RawRow>();
  const rows = (res.results ?? []).map((r) => ({
    key: `${r.variantId}:${r.locationId}`,
    variantId: r.variantId,
    productId: r.productId,
    productTitle: r.titleLocal || r.titleEn || r.slug,
    variantTitle: r.siblings > 1 ? r.variantTitle : null,
    sku: r.sku,
    vendor: r.vendor,
    locationId: r.locationId,
    locationName: r.locationName ?? r.locationId,
    onHand: r.onHand,
    reserved: r.reserved,
    available: r.onHand - r.reserved,
    incoming:
      (incoming.get(`${r.variantId}:${r.locationId}`) ?? 0) +
      (inTransit.get(`${r.variantId}:${r.locationId}`) ?? 0),
    imageMediaId: r.variantMedia ?? r.productMedia,
    managed: Boolean(owner && r.sku),
    reorderPoint: r.reorderPoint,
    reorderQty: r.reorderQty,
    variantAvailable: 0,
    variantIncoming: 0,
  }));
  // Low stock and the reorder suggestion look at the variant as a whole.
  const totals = new Map<string, { available: number; incoming: number }>();
  for (const r of rows) {
    const t = totals.get(r.variantId) ?? { available: 0, incoming: 0 };
    t.available += r.available;
    t.incoming += r.incoming;
    totals.set(r.variantId, t);
  }
  for (const r of rows) {
    const t = totals.get(r.variantId)!;
    r.variantAvailable = t.available;
    r.variantIncoming = t.incoming;
  }
  return rows;
}

/**
 * Low: this row still has stock, but the variant as a whole (every
 * location) is at or below its reorder point.
 */
export function isLowRow(r: InventoryRow): boolean {
  return (
    r.available > 0 && r.variantAvailable <= effectivePoint(r.reorderPoint)
  );
}

export function filterInventoryRows(
  rows: InventoryRow[],
  q: InventoryQuery,
): InventoryRow[] {
  const needle = q.q.toLowerCase();
  return rows.filter((r) => {
    if (q.stock === "out" && r.available > 0) return false;
    if (q.stock === "low" && !isLowRow(r)) return false;
    if (q.location && r.locationId !== q.location) return false;
    if (q.vendor && r.vendor !== q.vendor) return false;
    if (needle) {
      const hay =
        `${r.productTitle} ${r.variantTitle ?? ""} ${r.sku ?? ""} ${r.vendor ?? ""}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

export function inventoryCounts(rows: InventoryRow[]) {
  let out = 0;
  let low = 0;
  let units = 0;
  for (const r of rows) {
    units += Math.max(r.onHand, 0);
    if (r.available <= 0) out += 1;
    else if (isLowRow(r)) low += 1;
  }
  return { all: rows.length, out, low, units };
}

// ─── Adjust ─────────────────────────────────────────────────

export type AdjustMode = "delta" | "set";

export type AdjustInput = {
  variantId: string;
  locationId?: string;
  mode: AdjustMode;
  qty: number;
  reason: AdjustReason;
  note?: string | null;
};

export type AdjustError =
  | "bad_qty"
  | "bad_reason"
  | "not_found"
  | "managed"
  | "below_zero"
  | "bad_location";

export type AdjustOutcome =
  | {
      ok: true;
      variantId: string;
      locationId: string;
      previousOnHand: number;
      onHand: number;
      reserved: number;
      delta: number;
    }
  | { ok: false; variantId: string; error: AdjustError };

/** Validates the raw form / API fields. Pure. */
export function parseAdjust(raw: {
  variantId?: unknown;
  locationId?: unknown;
  mode?: unknown;
  qty?: unknown;
  reason?: unknown;
  note?: unknown;
}): { ok: true; input: AdjustInput } | { ok: false; error: AdjustError } {
  const variantId = typeof raw.variantId === "string" ? raw.variantId : "";
  if (!variantId) return { ok: false, error: "not_found" };
  const mode: AdjustMode = raw.mode === "set" ? "set" : "delta";
  const qtyText = String(raw.qty ?? "").trim();
  const qty = Number(qtyText);
  if (
    qtyText === "" ||
    !Number.isInteger(qty) ||
    Math.abs(qty) > MAX_ADJUST_QTY ||
    (mode === "set" && qty < 0) ||
    (mode === "delta" && qty === 0)
  ) {
    return { ok: false, error: "bad_qty" };
  }
  if (!isAdjustReason(raw.reason)) return { ok: false, error: "bad_reason" };
  const location =
    typeof raw.locationId === "string" && raw.locationId
      ? raw.locationId.slice(0, 64)
      : undefined;
  const note =
    typeof raw.note === "string" && raw.note.trim()
      ? raw.note.trim().slice(0, 500)
      : null;
  return {
    ok: true,
    input: {
      variantId,
      locationId: location,
      mode,
      qty,
      reason: raw.reason,
      note,
    },
  };
}

export type AdjustDeps = {
  env: App.Platform["env"];
  platform: BackgroundPlatform;
  content: ContentProvider;
  /** Who did it: a signed-in user, or an API key / MCP client. */
  actorId: string | null;
  via: "admin" | "admin_api" | "mcp" | "csv_import";
  apiKeyId?: string | null;
};

/**
 * One manual adjustment with every side effect: the Tonbab ownership
 * check, the ledger movement, an audit row, the `inventory.adjusted`
 * webhook and the back-in-stock mail when stock goes up.
 */
export async function adjustStock(
  deps: AdjustDeps,
  input: AdjustInput,
  ref: { refType?: MovementRefType; refId?: string | null } = {},
  owner?: Awaited<ReturnType<typeof stockOwner>>,
): Promise<AdjustOutcome> {
  const d1 = deps.env.DB;
  const variant = await d1
    .prepare(
      `SELECT v.id, v.sku, v.product_id AS productId, i.tracked
       FROM shop_product_variants v
       JOIN shop_inventory_items i ON i.variant_id = v.id
       WHERE v.id = ?1`,
    )
    .bind(input.variantId)
    .first<{
      id: string;
      sku: string | null;
      productId: string;
      tracked: number;
    }>();
  if (!variant || !variant.tracked) {
    return { ok: false, variantId: input.variantId, error: "not_found" };
  }
  const own = owner === undefined ? await stockOwner(d1) : owner;
  if (own && variant.sku) {
    return { ok: false, variantId: input.variantId, error: "managed" };
  }
  // No location given: the one checkout sells from. A named location
  // must be active; stock can start there (the level row is created).
  const location = input.locationId ?? (await fulfilmentLocationId(d1));
  if (input.locationId && !(await isActiveLocation(d1, location))) {
    return { ok: false, variantId: variant.id, error: "bad_location" };
  }
  markVariantChanged(variant.id);
  const moved = await applyMovement(d1, {
    variantId: variant.id,
    locationId: location,
    ensureLevel: true,
    reason: input.reason as MovementReason,
    change: input.mode === "set" ? { set: input.qty } : { delta: input.qty },
    note: input.note ?? null,
    actorId: deps.actorId,
    refType: ref.refType ?? null,
    refId: ref.refId ?? null,
  });
  if (!moved.applied) {
    return {
      ok: false,
      variantId: variant.id,
      error: moved.reason === "below_zero" ? "below_zero" : "not_found",
    };
  }
  if (moved.delta !== 0) {
    await logAudit(d1, deps.actorId, "inventory.adjusted", variant.id, {
      via: deps.via,
      ...(deps.apiKeyId ? { apiKeyId: deps.apiKeyId } : {}),
      productId: variant.productId,
      sku: variant.sku,
      location,
      reason: input.reason,
      mode: input.mode,
      delta: moved.delta,
      previousOnHand: moved.previousOnHand,
      newOnHand: moved.onHand,
      note: input.note ?? null,
    });
    background(
      deps.platform,
      dispatchEvent(deps.content, {
        event: "inventory.adjusted",
        payload: {
          sku: variant.sku,
          variant_id: variant.id,
          on_hand: moved.onHand,
          reserved: moved.reserved,
          available: moved.onHand - moved.reserved,
          previous_on_hand: moved.previousOnHand,
          reason: input.reason,
          origin: { via: deps.via },
          updated_at: new Date().toISOString(),
        },
      }),
    );
    if (moved.delta > 0) {
      background(deps.platform, notifyBackInStock(deps.env, d1, variant.id));
    }
  }
  return {
    ok: true,
    variantId: variant.id,
    locationId: location,
    previousOnHand: moved.previousOnHand,
    onHand: moved.onHand,
    reserved: moved.reserved,
    delta: moved.delta,
  };
}

/** The same change for many variants; one bad row never stops the rest. */
export async function adjustStockBulk(
  deps: AdjustDeps,
  keys: string[],
  change: Omit<AdjustInput, "variantId" | "locationId">,
): Promise<AdjustOutcome[]> {
  const owner = await stockOwner(deps.env.DB);
  const out: AdjustOutcome[] = [];
  for (const key of keys.slice(0, BULK_ADJUST_MAX)) {
    const [variantId, locationId] = splitKey(key);
    out.push(
      await adjustStock(deps, { ...change, variantId, locationId }, {}, owner),
    );
  }
  return out;
}

export function splitKey(key: string): [string, string] {
  const i = key.lastIndexOf(":");
  if (i <= 0) return [key, DEFAULT_LOCATION_ID];
  return [key.slice(0, i), key.slice(i + 1) || DEFAULT_LOCATION_ID];
}

// ─── History ────────────────────────────────────────────────

export type HistoryRow = {
  id: string;
  delta: number;
  /** on_hand after this movement. */
  balance: number;
  reason: string;
  refType: string | null;
  refId: string | null;
  /** Order, purchase order, transfer or count number it points at. */
  refLabel: string | null;
  note: string | null;
  actorName: string | null;
  createdAt: string;
};

/**
 * Newest ledger rows for one variant at one location, each with the
 * running balance after it.
 */
export async function loadHistory(
  d1: D1Database,
  variantId: string,
  locationId: string = DEFAULT_LOCATION_ID,
  limit: number = HISTORY_LIMIT,
): Promise<HistoryRow[]> {
  const res = await d1
    .prepare(
      `SELECT h.*, u.name AS actorName,
              COALESCE(o.order_number, po.number, tr.number, sc.number) AS orderNumber
       FROM (
         SELECT m.id, m.delta, m.reason, m.ref_type AS refType, m.ref_id AS refId,
                m.note, m.actor_id AS actorId, m.created_at AS createdAt,
                SUM(m.delta) OVER (ORDER BY m.created_at, m.rowid
                  ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS balance,
                m.rowid AS rid
         FROM shop_inventory_movements m
         WHERE m.variant_id = ?1 AND m.location_id = ?2
       ) h
       LEFT JOIN users u ON u.id = h.actorId
       LEFT JOIN shop_orders o ON h.refType = 'order' AND o.id = h.refId
       LEFT JOIN shop_purchase_orders po ON h.refType = 'purchase_order' AND po.id = h.refId
       LEFT JOIN shop_stock_transfers tr ON h.refType = 'transfer' AND tr.id = h.refId
       LEFT JOIN shop_stock_counts sc ON h.refType = 'stock_count' AND sc.id = h.refId
       ORDER BY h.createdAt DESC, h.rid DESC
       LIMIT ?3`,
    )
    .bind(variantId, locationId, limit)
    .all<
      Omit<HistoryRow, "refLabel"> & {
        actorId: string | null;
        orderNumber: string | null;
        rid: number;
      }
    >();
  return (res.results ?? []).map((r) => ({
    id: r.id,
    delta: r.delta,
    balance: r.balance,
    reason: r.reason,
    refType: r.refType,
    refId: r.refId,
    refLabel: r.orderNumber ?? null,
    note: r.note,
    actorName: r.actorName ?? null,
    createdAt: r.createdAt,
  }));
}

// ─── CSV ────────────────────────────────────────────────────

export const STOCK_CSV_HEADER = [
  "sku",
  "product",
  "variant",
  "location",
  "on_hand",
  "committed",
  "available",
  "incoming",
  "reorder_point",
  "reorder_qty",
] as const;

export function inventoryCsv(rows: InventoryRow[]): string {
  return toCsv(
    STOCK_CSV_HEADER,
    rows.map((r) => [
      r.sku,
      r.productTitle,
      r.variantTitle,
      r.locationName,
      r.onHand,
      r.reserved,
      r.available,
      r.incoming,
      r.reorderPoint,
      r.reorderQty,
    ]),
  );
}

export type StockCsvError =
  | "empty"
  | "too_large"
  | "too_many_rows"
  | "no_sku_column"
  | "no_on_hand_column";

export type StockPlanRowError =
  | "sku_missing"
  | "unknown_sku"
  | "unknown_location"
  | "bad_qty"
  | "bad_reorder"
  | "reorder_conflict"
  | "duplicate_sku"
  | "managed";

export type ReorderChange = {
  fromPoint: number | null;
  fromQty: number | null;
  toPoint: number | null;
  toQty: number | null;
};

export type StockPlanRow = {
  line: number;
  sku: string;
  title: string | null;
  variantId: string | null;
  locationId: string;
  from: number | null;
  /** Null when the row leaves on hand alone. */
  to: number | null;
  /** Set when the row changes the variant's reorder point or qty. */
  reorder?: ReorderChange | null;
  kind: "update" | "unchanged" | "error";
  error?: StockPlanRowError;
};

export type StockPlan = {
  rows: StockPlanRow[];
  counts: { update: number; unchanged: number; error: number };
};

type ParsedStockRow = {
  line: number;
  sku: string;
  /** Null when the file has no on_hand column. */
  onHand: string | null;
  location: string;
  /** Undefined when the file has no such column. */
  reorderPoint?: string;
  reorderQty?: string;
};

type ParsedStockCsv =
  { ok: true; rows: ParsedStockRow[] } | { ok: false; error: StockCsvError };

/**
 * Reads `sku` and `on_hand` (plus an optional `location`) and, from
 * 5.3, the optional `reorder_point` / `reorder_qty`. A file needs `sku`
 * and at least one of those. Other columns, such as the export's product
 * and committed, are ignored, so an export edited in a spreadsheet
 * imports back as is.
 */
export function parseStockCsv(text: string): ParsedStockCsv {
  if (text.length > STOCK_CSV_MAX_BYTES)
    return { ok: false, error: "too_large" };
  const all = parseCsvRows(text);
  if (all.length < 2) return { ok: false, error: "empty" };
  const header = all[0].map((h) => h.trim().toLowerCase());
  const skuAt = header.indexOf("sku");
  const qtyAt = header.indexOf("on_hand");
  const locAt = header.indexOf("location");
  const pointAt = header.indexOf("reorder_point");
  const rqAt = header.indexOf("reorder_qty");
  if (skuAt < 0) return { ok: false, error: "no_sku_column" };
  if (qtyAt < 0 && pointAt < 0 && rqAt < 0)
    return { ok: false, error: "no_on_hand_column" };
  if (all.length - 1 > STOCK_CSV_MAX_ROWS) {
    return { ok: false, error: "too_many_rows" };
  }
  return {
    ok: true,
    rows: all.slice(1).map((r, i) => ({
      line: i + 2,
      sku: (r[skuAt] ?? "").trim().replace(/^'/, ""),
      onHand: qtyAt >= 0 ? (r[qtyAt] ?? "").trim() : null,
      location: locAt >= 0 ? (r[locAt] ?? "").trim() : "",
      ...(pointAt >= 0 ? { reorderPoint: (r[pointAt] ?? "").trim() } : {}),
      ...(rqAt >= 0 ? { reorderQty: (r[rqAt] ?? "").trim() } : {}),
    })),
  };
}

/** The dry run: what would change, row by row. Read-only. */
export async function planStockImport(
  d1: D1Database,
  locale: string,
  rows: ParsedStockRow[],
): Promise<StockPlan> {
  const current = await loadInventoryRows(d1, locale);
  const byKey = new Map(
    current
      .filter((r) => r.sku)
      .map((r) => [`${r.sku}\u0000${r.locationId}`, r]),
  );
  // Any row of a SKU, for stock that starts at a new location.
  const bySku = new Map<string, InventoryRow>();
  for (const r of current) if (r.sku && !bySku.has(r.sku)) bySku.set(r.sku, r);
  // The location column takes an id or a name (the export writes names).
  const locations = (await listLocations(d1)).filter((l) => l.active);
  const locationByKey = new Map<string, string>();
  for (const l of locations) {
    locationByKey.set(l.id.toLowerCase(), l.id);
    locationByKey.set(l.name.toLowerCase(), l.id);
  }
  const fallback = await fulfilmentLocationId(d1);
  const seen = new Set<string>();
  // Reorder values are per variant: the first row of a SKU sets them.
  const reorderBySku = new Map<
    string,
    { point: number | null | undefined; qty: number | null | undefined }
  >();
  const out: StockPlanRow[] = [];
  for (const r of rows) {
    const resolved = r.location
      ? locationByKey.get(r.location.toLowerCase())
      : fallback;
    const locationId = resolved ?? r.location;
    const base: StockPlanRow = {
      line: r.line,
      sku: r.sku,
      title: null,
      variantId: null,
      locationId,
      from: null,
      to: null,
      kind: "error",
    };
    if (!r.sku) {
      out.push({ ...base, error: "sku_missing" });
      continue;
    }
    if (!resolved) {
      out.push({ ...base, error: "unknown_location" });
      continue;
    }
    const key = `${r.sku}\u0000${locationId}`;
    if (seen.has(key)) {
      out.push({ ...base, error: "duplicate_sku" });
      continue;
    }
    seen.add(key);
    const level = byKey.get(key);
    const hit = level ?? bySku.get(r.sku);
    if (!hit) {
      out.push({ ...base, error: "unknown_sku" });
      continue;
    }
    const from = level ? level.onHand : 0;
    const titled = {
      ...base,
      title: hit.variantTitle
        ? `${hit.productTitle} · ${hit.variantTitle}`
        : hit.productTitle,
      variantId: hit.variantId,
      from,
    };
    // On hand: an empty cell leaves stock alone only when the file also
    // carries reorder columns (a reorder-only edit).
    const hasReorderCols =
      r.reorderPoint !== undefined || r.reorderQty !== undefined;
    let to: number | null = null;
    if (r.onHand !== null && !(r.onHand === "" && hasReorderCols)) {
      const qty = Number(r.onHand);
      if (
        r.onHand === "" ||
        !Number.isInteger(qty) ||
        qty < 0 ||
        qty > MAX_ADJUST_QTY
      ) {
        out.push({ ...titled, error: "bad_qty" });
        continue;
      }
      to = qty;
    }
    let reorder: ReorderChange | null = null;
    if (hasReorderCols) {
      const p = parseReorderValue(r.reorderPoint);
      const q = parseReorderValue(r.reorderQty);
      if (!p.ok || !q.ok) {
        out.push({ ...titled, to, error: "bad_reorder" });
        continue;
      }
      const prior = reorderBySku.get(r.sku);
      if (prior) {
        if (
          (p.value !== undefined && p.value !== prior.point) ||
          (q.value !== undefined && q.value !== prior.qty)
        ) {
          out.push({ ...titled, to, error: "reorder_conflict" });
          continue;
        }
      } else {
        reorderBySku.set(r.sku, { point: p.value, qty: q.value });
        const toPoint = p.value === undefined ? hit.reorderPoint : p.value;
        const toQty = q.value === undefined ? hit.reorderQty : q.value;
        if (toPoint !== hit.reorderPoint || toQty !== hit.reorderQty) {
          reorder = {
            fromPoint: hit.reorderPoint,
            fromQty: hit.reorderQty,
            toPoint,
            toQty,
          };
        }
      }
    }
    const stockChanges = to !== null && to !== from;
    if (hit.managed && (stockChanges || reorder)) {
      out.push({ ...titled, to, reorder, error: "managed" });
      continue;
    }
    out.push({
      ...titled,
      to,
      reorder,
      kind: stockChanges || reorder ? "update" : "unchanged",
    });
  }
  const counts = { update: 0, unchanged: 0, error: 0 };
  for (const r of out) counts[r.kind] += 1;
  return { rows: out, counts };
}

export type StockImportFailure = {
  line: number;
  sku: string;
  error: AdjustError | "bad_value";
};

/**
 * Applies a plan's `update` rows: on hand as `count` movements (set to
 * N), reorder changes through saveReorderSettings (audited, in batches).
 */
export async function applyStockImport(
  deps: AdjustDeps,
  plan: StockPlan,
): Promise<{ updated: number; failed: StockImportFailure[] }> {
  const owner = await stockOwner(deps.env.DB);
  const done = new Set<number>();
  const failed: StockImportFailure[] = [];
  const reorders: Array<{ line: number; sku: string; update: ReorderUpdate }> =
    [];
  for (const r of plan.rows) {
    if (r.kind !== "update" || !r.variantId) continue;
    if (r.reorder) {
      reorders.push({
        line: r.line,
        sku: r.sku,
        update: {
          variantId: r.variantId,
          reorderPoint: r.reorder.toPoint,
          reorderQty: r.reorder.toQty,
        },
      });
    }
    if (r.to === null || r.to === r.from) continue;
    const res = await adjustStock(
      deps,
      {
        variantId: r.variantId,
        locationId: r.locationId,
        mode: "set",
        qty: r.to,
        reason: "count",
        note: "Stock CSV import",
      },
      { refType: "import" },
      owner,
    );
    if (res.ok) done.add(r.line);
    else failed.push({ line: r.line, sku: r.sku, error: res.error });
  }
  const reorderDeps: ReorderDeps = {
    d1: deps.env.DB,
    actorId: deps.actorId,
    via: "csv_import",
  };
  for (let i = 0; i < reorders.length; i += 500) {
    const chunk = reorders.slice(i, i + 500);
    const res = await saveReorderSettings(
      reorderDeps,
      chunk.map((c) => c.update),
    );
    res.forEach((o, k) => {
      const c = chunk[k];
      if (o.ok) {
        if (!failed.some((f) => f.line === c.line)) done.add(c.line);
      } else {
        done.delete(c.line);
        failed.push({ line: c.line, sku: c.sku, error: o.error });
      }
    });
  }
  return { updated: done.size, failed };
}
