/**
 * Reorder points and the low-stock list (#368, part 6).
 *
 * Each tracked variant may carry a `reorder_point` and a `reorder_qty`
 * (0080, on `shop_inventory_items`). A variant is low when its available
 * stock (on hand − committed, summed over every location) is at or below
 * its reorder point, or the store's low-stock line when it has none.
 * "Create PO for these" suggests `reorder_qty` when set, otherwise enough
 * to get back to twice the reorder point, net of what is already coming.
 *
 * Writes go through `saveReorderSettings()`: one batch, an audit row, and
 * refused for SKU'd variants while Tonbab owns stock (same rule as the
 * stock edits).
 */
import { logAudit } from "$lib/server/audit";
import { stockOwner } from "$lib/server/connectors/tonbab";
import { incomingByLevel } from "$plugins/shop/purchase-orders";
import { inTransitByLevel } from "$plugins/shop/transfers";
import { LOW_STOCK_THRESHOLD } from "./admin-products";

export { LOW_STOCK_THRESHOLD };
export const REORDER_MAX = 1_000_000;
/** The most rows "Create PO for these" puts on one draft. */
export const REORDER_PO_MAX = 200;
/** Updates per call (inventory bulk, API, MCP). The CSV import chunks. */
export const REORDER_BATCH_MAX = 500;

// ─── Pure helpers ───────────────────────────────────────────

/**
 * One reorder field from a form, CSV cell or JSON body. `""` / `null`
 * clears it; `undefined` means "not given" (leave it alone).
 */
export function parseReorderValue(
  raw: unknown,
):
  | { ok: true; value: number | null | undefined }
  | { ok: false; error: "bad_value" } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: null };
  const text = String(raw).trim();
  if (text === "") return { ok: true, value: null };
  const n = Number(text);
  if (!Number.isInteger(n) || n < 0 || n > REORDER_MAX) {
    return { ok: false, error: "bad_value" };
  }
  return { ok: true, value: n };
}

/** The reorder point that applies: the variant's own, or the store line. */
export function effectivePoint(point: number | null | undefined): number {
  return point ?? LOW_STOCK_THRESHOLD;
}

/**
 * What to order for one low variant: its reorder qty when set, otherwise
 * enough to reach twice the reorder point, net of available and incoming.
 * Never less than 1.
 */
export function suggestReorderQty(r: {
  reorderPoint: number | null;
  reorderQty: number | null;
  available: number;
  incoming: number;
}): number {
  if (r.reorderQty !== null && r.reorderQty > 0) return r.reorderQty;
  return Math.max(
    1,
    effectivePoint(r.reorderPoint) * 2 - Math.max(r.available, 0) - r.incoming,
  );
}

// ─── Reads ──────────────────────────────────────────────────

export type ReorderSettings = {
  variantId: string;
  sku: string | null;
  tracked: boolean;
  reorderPoint: number | null;
  reorderQty: number | null;
};

/** Units still to come per variant: open POs plus transfers in transit. */
export async function incomingByVariant(
  d1: D1Database,
): Promise<Map<string, number>> {
  const [po, tr] = await Promise.all([
    incomingByLevel(d1),
    inTransitByLevel(d1),
  ]);
  const out = new Map<string, number>();
  for (const m of [po, tr]) {
    for (const [key, qty] of m) {
      const variantId = key.slice(0, key.lastIndexOf(":"));
      out.set(variantId, (out.get(variantId) ?? 0) + qty);
    }
  }
  return out;
}

export type LowStockRow = {
  variantId: string;
  productId: string;
  productTitle: string;
  /** Null when the product has one variant. */
  variantTitle: string | null;
  sku: string | null;
  /** Available over every location (on hand − committed). */
  available: number;
  incoming: number;
  /** The variant's own reorder point; null = the store line applies. */
  reorderPoint: number | null;
  reorderQty: number | null;
  /** The point it was compared with. */
  point: number;
  suggestedQty: number;
  /** True while Tonbab owns this variant's stock. */
  managed: boolean;
};

/**
 * Tracked, active variants at or below their reorder point, lowest first
 * (furthest under the point). One query: the per-variant sum uses the
 * levels primary key, and the total comes from a window count.
 */
export async function loadLowStock(
  d1: D1Database,
  opts: { locale: string; limit?: number },
): Promise<{ rows: LowStockRow[]; total: number; stockOwner: string | null }> {
  const limit = Math.min(Math.max(opts.limit ?? 5, 1), REORDER_PO_MAX);
  const [owner, incoming] = await Promise.all([
    stockOwner(d1),
    incomingByVariant(d1),
  ]);
  const res = await d1
    .prepare(
      `SELECT x.*, COUNT(*) OVER () AS total FROM (
         SELECT v.id AS variantId, v.product_id AS productId, v.sku,
                v.title_cached AS variantTitle, p.slug,
                lt.title AS titleLocal, le.title AS titleEn,
                i.reorder_point AS reorderPoint, i.reorder_qty AS reorderQty,
                COALESCE(i.reorder_point, ?2) AS point,
                COALESCE((SELECT SUM(l.on_hand - l.reserved)
                            FROM shop_inventory_levels l
                           WHERE l.item_id = i.id), 0) AS available,
                (SELECT COUNT(*) FROM shop_product_variants s
                  WHERE s.product_id = v.product_id AND s.status = 'active') AS siblings,
                v.position
         FROM shop_inventory_items i
         JOIN shop_product_variants v ON v.id = i.variant_id AND v.status = 'active'
         JOIN shop_products p ON p.id = v.product_id AND p.status <> 'archived'
         LEFT JOIN shop_product_localizations lt ON lt.product_id = p.id AND lt.locale = ?1
         LEFT JOIN shop_product_localizations le ON le.product_id = p.id AND le.locale = 'en'
         WHERE i.tracked = 1
       ) x
       WHERE x.available <= x.point
       ORDER BY x.available - x.point, COALESCE(x.titleLocal, x.titleEn, x.slug) COLLATE NOCASE, x.position
       LIMIT ?3`,
    )
    .bind(opts.locale, LOW_STOCK_THRESHOLD, limit)
    .all<{
      variantId: string;
      productId: string;
      sku: string | null;
      variantTitle: string | null;
      slug: string;
      titleLocal: string | null;
      titleEn: string | null;
      reorderPoint: number | null;
      reorderQty: number | null;
      point: number;
      available: number;
      siblings: number;
      total: number;
    }>();
  const raw = res.results ?? [];
  return {
    stockOwner: owner?.name ?? null,
    total: raw[0]?.total ?? 0,
    rows: raw.map((r) => {
      const inc = incoming.get(r.variantId) ?? 0;
      return {
        variantId: r.variantId,
        productId: r.productId,
        productTitle: r.titleLocal || r.titleEn || r.slug,
        variantTitle: r.siblings > 1 ? r.variantTitle : null,
        sku: r.sku,
        available: r.available,
        incoming: inc,
        reorderPoint: r.reorderPoint,
        reorderQty: r.reorderQty,
        point: r.point,
        suggestedQty: suggestReorderQty({
          reorderPoint: r.reorderPoint,
          reorderQty: r.reorderQty,
          available: r.available,
          incoming: inc,
        }),
        managed: Boolean(owner && r.sku),
      };
    }),
  };
}

/** Current settings for some variants (ids the caller already checked). */
export async function loadReorderSettings(
  d1: D1Database,
  variantIds: string[],
): Promise<Map<string, ReorderSettings>> {
  const out = new Map<string, ReorderSettings>();
  const ids = [...new Set(variantIds)];
  // D1 caps bound parameters per statement at 100.
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const res = await d1
      .prepare(
        `SELECT v.id AS variantId, v.sku, i.tracked,
                i.reorder_point AS reorderPoint, i.reorder_qty AS reorderQty
         FROM shop_product_variants v
         JOIN shop_inventory_items i ON i.variant_id = v.id
         WHERE v.id IN (${chunk.map((_, k) => `?${k + 1}`).join(",")})`,
      )
      .bind(...chunk)
      .all<{
        variantId: string;
        sku: string | null;
        tracked: number;
        reorderPoint: number | null;
        reorderQty: number | null;
      }>();
    for (const r of res.results ?? []) {
      out.set(r.variantId, { ...r, tracked: Boolean(r.tracked) });
    }
  }
  return out;
}

// ─── Writes ─────────────────────────────────────────────────

export type ReorderVia = "admin" | "admin_api" | "mcp" | "csv_import";

export type ReorderDeps = {
  d1: D1Database;
  actorId: string | null;
  via: ReorderVia;
  apiKeyId?: string | null;
};

export type ReorderUpdate = {
  variantId: string;
  /** undefined = leave alone, null = clear. */
  reorderPoint?: number | null;
  reorderQty?: number | null;
};

export type ReorderError = "not_found" | "managed" | "bad_value";

export type ReorderOutcome =
  | {
      ok: true;
      variantId: string;
      sku: string | null;
      reorderPoint: number | null;
      reorderQty: number | null;
      changed: boolean;
    }
  | { ok: false; variantId: string; error: ReorderError };

const valid = (v: number | null | undefined) =>
  v === undefined ||
  v === null ||
  (Number.isInteger(v) && v >= 0 && v <= REORDER_MAX);

/**
 * Sets reorder point and / or reorder qty for up to REORDER_BATCH_MAX
 * variants. One bad row never stops the rest. Changed rows are written in
 * one batch and audited (`inventory.reorder_updated`, one row per variant,
 * or one summary row when a call changes more than 100).
 */
export async function saveReorderSettings(
  deps: ReorderDeps,
  updates: ReorderUpdate[],
): Promise<ReorderOutcome[]> {
  const list = updates.slice(0, REORDER_BATCH_MAX);
  if (!list.length) return [];
  const [owner, current] = await Promise.all([
    stockOwner(deps.d1),
    loadReorderSettings(
      deps.d1,
      list.map((u) => u.variantId),
    ),
  ]);
  const out: ReorderOutcome[] = [];
  const writes: Array<{
    cur: ReorderSettings;
    point: number | null;
    qty: number | null;
  }> = [];
  const planned = new Map<
    string,
    { point: number | null; qty: number | null }
  >();
  for (const u of list) {
    const cur = current.get(u.variantId);
    if (!cur || !cur.tracked) {
      out.push({ ok: false, variantId: u.variantId, error: "not_found" });
      continue;
    }
    if (owner && cur.sku) {
      out.push({ ok: false, variantId: u.variantId, error: "managed" });
      continue;
    }
    if (!valid(u.reorderPoint) || !valid(u.reorderQty)) {
      out.push({ ok: false, variantId: u.variantId, error: "bad_value" });
      continue;
    }
    // A variant named twice in one call: the later values win.
    const base = planned.get(u.variantId) ?? {
      point: cur.reorderPoint,
      qty: cur.reorderQty,
    };
    const point = u.reorderPoint === undefined ? base.point : u.reorderPoint;
    const qty = u.reorderQty === undefined ? base.qty : u.reorderQty;
    planned.set(u.variantId, { point, qty });
    const changed = point !== cur.reorderPoint || qty !== cur.reorderQty;
    if (changed) {
      const at = writes.findIndex((w) => w.cur.variantId === u.variantId);
      if (at >= 0) writes.splice(at, 1);
      writes.push({ cur, point, qty });
    }
    out.push({
      ok: true,
      variantId: u.variantId,
      sku: cur.sku,
      reorderPoint: point,
      reorderQty: qty,
      changed,
    });
  }
  if (writes.length) {
    const stmt = deps.d1.prepare(
      `UPDATE shop_inventory_items SET reorder_point = ?1, reorder_qty = ?2 WHERE variant_id = ?3`,
    );
    for (let i = 0; i < writes.length; i += 100) {
      await deps.d1.batch(
        writes
          .slice(i, i + 100)
          .map((w) => stmt.bind(w.point, w.qty, w.cur.variantId)),
      );
    }
    const via = {
      via: deps.via,
      ...(deps.apiKeyId ? { apiKeyId: deps.apiKeyId } : {}),
    };
    const change = (w: (typeof writes)[number]) => ({
      variantId: w.cur.variantId,
      sku: w.cur.sku,
      before: {
        reorderPoint: w.cur.reorderPoint,
        reorderQty: w.cur.reorderQty,
      },
      after: { reorderPoint: w.point, reorderQty: w.qty },
    });
    if (writes.length <= 100) {
      for (const w of writes) {
        await logAudit(
          deps.d1,
          deps.actorId,
          "inventory.reorder_updated",
          w.cur.variantId,
          { ...via, ...change(w) },
        );
      }
    } else {
      await logAudit(
        deps.d1,
        deps.actorId,
        "inventory.reorder_updated",
        "bulk",
        {
          ...via,
          count: writes.length,
          changes: writes.map(change),
        },
      );
    }
  }
  // Callers read the final state per variant; a repeated id reports it.
  return out.map((o) =>
    o.ok
      ? {
          ...o,
          reorderPoint: planned.get(o.variantId)!.point,
          reorderQty: planned.get(o.variantId)!.qty,
        }
      : o,
  );
}
