/**
 * Admin API for the stock ledger (#368, part 2):
 *
 *   POST /api/v1/admin/inventory/{sku}/adjust    (inventory:write)
 *   GET  /api/v1/admin/inventory/{sku}/movements (inventory:read)
 *
 * `adjust` is the reason-coded manual change the Inventory page makes
 * (the existing PUT stays the stock master's absolute set). It goes
 * through the same `adjustStock()`: ledger row, audit, webhook,
 * back-in-stock mail, and a 409 while Tonbab owns the SKU.
 */
import type { BackgroundPlatform } from "$lib/server/background";
import type { ContentProvider } from "$lib/server/content/types";
import {
  adjustStock,
  loadHistory,
  parseAdjust,
  type AdjustError,
} from "$lib/server/shop/inventory-admin";
import { ADJUST_REASONS } from "$plugins/shop/inventory-movements";
import { fulfilmentLocationId } from "$plugins/shop/locations";
import { AdminApiError, type AdminApiErrorCode } from "./errors";

type Deps = {
  env: App.Platform["env"];
  content: ContentProvider;
  platform: BackgroundPlatform;
  apiKey: { id: string; createdBy: string | null };
};

async function variantForSku(
  d1: D1Database,
  sku: string,
): Promise<{ id: string }> {
  const v = await d1
    .prepare(`SELECT id FROM shop_product_variants WHERE sku = ?1`)
    .bind(sku.trim())
    .first<{ id: string }>();
  if (!v) {
    throw new AdminApiError(
      404,
      "sku_not_found",
      `No variant has SKU ${sku}.`,
      {
        sku,
      },
    );
  }
  return v;
}

const ERRORS: Record<AdjustError, [number, AdminApiErrorCode, string]> = {
  bad_qty: [
    400,
    "invalid_request",
    "Pass exactly one of delta (a non-zero integer) or set (an integer >= 0).",
  ],
  bad_reason: [
    400,
    "invalid_request",
    `reason must be one of: ${ADJUST_REASONS.join(", ")}.`,
  ],
  not_found: [409, "not_tracked", "Stock is not tracked for this SKU."],
  managed: [
    409,
    "conflict",
    "Stock is managed in Tonbab while it is connected. Change it there.",
  ],
  below_zero: [409, "below_zero", "Stock cannot go below 0."],
  bad_location: [
    400,
    "invalid_request",
    "location must be the id of an active location.",
  ],
};

export async function adjustStockViaApi(
  deps: Deps,
  sku: string,
  body: unknown,
) {
  const b = (body ?? {}) as Record<string, unknown>;
  const hasDelta = b.delta !== undefined && b.delta !== null;
  const hasSet = b.set !== undefined && b.set !== null;
  if (hasDelta === hasSet) {
    const [status, code, message] = ERRORS.bad_qty;
    throw new AdminApiError(status, code, message, { field: "delta" });
  }
  const variant = await variantForSku(deps.env.DB, sku);
  const parsed = parseAdjust({
    variantId: variant.id,
    locationId: b.location,
    mode: hasSet ? "set" : "delta",
    qty: hasSet ? b.set : b.delta,
    reason: b.reason,
    note: b.note,
  });
  if (!parsed.ok) {
    const [status, code, message] = ERRORS[parsed.error];
    throw new AdminApiError(status, code, message, {
      field: parsed.error === "bad_reason" ? "reason" : "delta",
    });
  }
  const res = await adjustStock(
    {
      env: deps.env,
      platform: deps.platform,
      content: deps.content,
      actorId: deps.apiKey.createdBy,
      via: "admin_api",
      apiKeyId: deps.apiKey.id,
    },
    parsed.input,
    { refType: "api_key", refId: deps.apiKey.id },
  );
  if (!res.ok) {
    const [status, code, message] = ERRORS[res.error];
    throw new AdminApiError(status, code, message, { sku });
  }
  return {
    sku,
    variant_id: res.variantId,
    location: res.locationId,
    previous_on_hand: res.previousOnHand,
    on_hand: res.onHand,
    reserved: res.reserved,
    available: res.onHand - res.reserved,
    delta: res.delta,
    reason: parsed.input.reason,
  };
}

export async function listMovementsViaApi(
  d1: D1Database,
  sku: string,
  url: URL,
) {
  const variant = await variantForSku(d1, sku);
  const location =
    url.searchParams.get("location")?.slice(0, 64) ||
    (await fulfilmentLocationId(d1));
  const rawLimit = Number(url.searchParams.get("limit") ?? 50);
  const limit = Number.isInteger(rawLimit)
    ? Math.min(Math.max(rawLimit, 1), 100)
    : 50;
  const rows = await loadHistory(d1, variant.id, location, limit);
  return {
    sku,
    variant_id: variant.id,
    location,
    data: rows.map((r) => ({
      id: r.id,
      delta: r.delta,
      balance: r.balance,
      reason: r.reason,
      ref_type: r.refType,
      ref_id: r.refId,
      note: r.note,
      created_at: r.createdAt,
    })),
  };
}
