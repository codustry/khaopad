/**
 * Admin API for reorder points, low stock, the stock reports and the
 * cost method (#368, part 6):
 *
 *   PUT /inventory/{sku}/reorder        (inventory:write) { "reorder_point": int|null, "reorder_qty": int|null }
 *   GET /reports/low-stock              (inventory:read)  ?limit=
 *   GET /reports/inventory-value        (inventory:read)  ?by=location|vendor&location=
 *   GET /reports/stock-movements        (inventory:read)  ?from&to&reason&location&sku&cursor&limit
 *   GET /settings/cost-method           (inventory:read)
 *   PUT /settings/cost-method           (inventory:write) { "method": "average" | "last" }
 *
 * Same rules as the admin pages: Tonbab lock on reorder edits for SKU'd
 * variants, audited writes (`inventory.reorder_updated`,
 * `settings.cost_method`, via admin_api), reports aggregated or paged in
 * SQL.
 */
import { saveCostMethod } from "$lib/server/shop/purchasing-admin";
import {
  loadLowStock,
  parseReorderValue,
  REORDER_PO_MAX,
  saveReorderSettings,
} from "$lib/server/shop/reorder";
import {
  buildInventoryValue,
  listMovementReport,
  MOVEMENT_PAGE_MAX,
  movementSummary,
  parseMovementFilters,
  parseValueGroup,
  variantIdForSku,
} from "$lib/server/shop/stock-reports";
import { getCostMethod } from "$plugins/shop/purchase-orders";
import { AdminApiError } from "./errors";

type Key = { id: string; createdBy: string | null };

function asBody(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new AdminApiError(400, "invalid_request", "Body must be an object.");
  }
  return input as Record<string, unknown>;
}

function limitOf(url: URL, fallback: number, max: number): number {
  const raw = url.searchParams.get("limit");
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new AdminApiError(
      400,
      "invalid_request",
      `limit must be an integer from 1 to ${max}.`,
      { param: "limit" },
    );
  }
  return n;
}

// ─── Reorder points ─────────────────────────────────────────

export async function setReorderViaApi(
  d1: D1Database,
  key: Key,
  sku: string,
  input: unknown,
) {
  const b = asBody(input);
  if (!("reorder_point" in b) && !("reorder_qty" in b)) {
    throw new AdminApiError(
      400,
      "invalid_request",
      "Pass reorder_point and/or reorder_qty (a whole number 0 or more, or null to clear).",
    );
  }
  const point = parseReorderValue(b.reorder_point);
  const qty = parseReorderValue(b.reorder_qty);
  if (!point.ok || !qty.ok) {
    throw new AdminApiError(
      400,
      "invalid_request",
      "reorder_point and reorder_qty must be whole numbers from 0 to 1000000, or null.",
      { field: point.ok ? "reorder_qty" : "reorder_point" },
    );
  }
  const variantId = await variantIdForSku(d1, sku.trim());
  if (!variantId) {
    throw new AdminApiError(
      404,
      "sku_not_found",
      `No variant has SKU ${sku}.`,
      {
        sku,
      },
    );
  }
  const [res] = await saveReorderSettings(
    { d1, actorId: key.createdBy, via: "admin_api", apiKeyId: key.id },
    [{ variantId, reorderPoint: point.value, reorderQty: qty.value }],
  );
  if (!res.ok) {
    if (res.error === "managed") {
      throw new AdminApiError(
        409,
        "conflict",
        "Stock is managed in Tonbab while it is connected. Change it there.",
        { sku },
      );
    }
    throw new AdminApiError(
      409,
      "not_tracked",
      "Stock is not tracked for this SKU.",
      { sku },
    );
  }
  return {
    sku: res.sku,
    variant_id: res.variantId,
    reorder_point: res.reorderPoint,
    reorder_qty: res.reorderQty,
    changed: res.changed,
  };
}

export async function lowStockViaApi(d1: D1Database, url: URL) {
  const limit = limitOf(url, 50, REORDER_PO_MAX);
  const low = await loadLowStock(d1, { locale: "en", limit });
  return {
    total: low.total,
    data: low.rows.map((r) => ({
      sku: r.sku,
      variant_id: r.variantId,
      product_id: r.productId,
      title: r.variantTitle
        ? `${r.productTitle} · ${r.variantTitle}`
        : r.productTitle,
      available: r.available,
      incoming: r.incoming,
      reorder_point: r.reorderPoint,
      reorder_qty: r.reorderQty,
      /** The point it was compared with (the store line when unset). */
      effective_reorder_point: r.point,
      suggested_qty: r.suggestedQty,
      managed: r.managed,
    })),
  };
}

// ─── Reports ────────────────────────────────────────────────

export async function inventoryValueViaApi(d1: D1Database, url: URL) {
  const by = parseValueGroup(url.searchParams.get("by"));
  const report = await buildInventoryValue(d1, {
    by,
    location: url.searchParams.get("location"),
  });
  const row = (r: {
    items: number;
    units: number;
    valueSatang: number;
    missingCost: number;
  }) => ({
    items: r.items,
    units: r.units,
    value_satang: r.valueSatang,
    items_without_cost: r.missingCost,
  });
  return {
    by: report.by,
    location: report.location,
    currency: "THB",
    data: report.rows.map((r) => ({
      key: r.key,
      name: r.label,
      ...row(r),
    })),
    totals: row(report.totals),
  };
}

export async function stockMovementsViaApi(d1: D1Database, url: URL) {
  const parsed = parseMovementFilters(url.searchParams);
  const limit = limitOf(url, 50, MOVEMENT_PAGE_MAX);
  let variantId: string | null = null;
  if (parsed.sku) {
    const id = await variantIdForSku(d1, parsed.sku);
    if (!id) {
      throw new AdminApiError(
        404,
        "sku_not_found",
        `No variant has SKU ${parsed.sku}.`,
        { sku: parsed.sku },
      );
    }
    variantId = id;
  }
  const f = {
    from: parsed.from,
    to: parsed.to,
    reason: parsed.reason,
    location: parsed.location,
    variantId,
  };
  const cursor = url.searchParams.get("cursor");
  const [page, summary] = await Promise.all([
    listMovementReport(d1, f, { locale: "en", cursor, limit }),
    // The summary is the same for every page; only the first carries it.
    cursor ? Promise.resolve(null) : movementSummary(d1, f),
  ]);
  return {
    from: f.from,
    to: f.to,
    data: page.rows.map((r) => ({
      id: r.id,
      created_at: r.createdAt,
      sku: r.sku,
      variant_id: r.variantId,
      title: r.productTitle
        ? r.variantTitle
          ? `${r.productTitle} · ${r.variantTitle}`
          : r.productTitle
        : null,
      location: r.locationId,
      delta: r.delta,
      reason: r.reason,
      ref_type: r.refType,
      ref_id: r.refId,
      ref_label: r.refLabel,
      note: r.note,
    })),
    has_more: page.nextCursor !== null,
    next_cursor: page.nextCursor,
    ...(summary
      ? {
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
        }
      : {}),
  };
}

// ─── Cost method ────────────────────────────────────────────

export async function getCostMethodViaApi(d1: D1Database) {
  return { method: await getCostMethod(d1) };
}

export async function setCostMethodViaApi(
  d1: D1Database,
  key: Key,
  input: unknown,
) {
  const b = asBody(input);
  const res = await saveCostMethod(
    { d1, actorId: key.createdBy, via: "admin_api", apiKeyId: key.id },
    b.method,
  );
  if (!res.ok) {
    throw new AdminApiError(
      400,
      "invalid_request",
      'method must be "average" (moving average) or "last" (last cost).',
      { field: "method" },
    );
  }
  return { method: res.method };
}
