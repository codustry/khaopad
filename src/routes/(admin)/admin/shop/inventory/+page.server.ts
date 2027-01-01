/**
 * /admin/shop/inventory — Products › Inventory (#368, part 2).
 *
 * One table of every tracked variant per location: on hand, committed
 * (held for checkouts) and available, with inline and bulk adjustments
 * that each carry a reason and land as ledger movements. Admin and
 * super admin only. While Tonbab owns stock, SKU'd rows are read-only.
 * Logic: $lib/server/shop/inventory-admin.
 */
import { listLocations } from "$plugins/shop/locations";
import { error, fail, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { parsePage } from "$lib/pagination";
import { parseBulkIds } from "$lib/server/admin/bulk";
import {
  byNumber,
  byString,
  parseSort,
  sortRows,
} from "$lib/server/admin/sort";
import { listSavedViews } from "$lib/server/admin/saved-views";
import { stockOwner } from "$lib/server/connectors/tonbab";
import {
  ADJUST_REASONS,
  BULK_ADJUST_MAX,
  INVENTORY_PAGE_SIZE,
  LOW_STOCK_THRESHOLD,
  adjustStock,
  adjustStockBulk,
  filterInventoryRows,
  inventoryCounts,
  loadInventoryRows,
  parseAdjust,
  parseInventoryQuery,
  type InventoryRow,
} from "$lib/server/shop/inventory-admin";
import type { Actions, PageServerLoad } from "./$types";

const SORTABLE = [
  "product",
  "sku",
  "on_hand",
  "committed",
  "available",
  "incoming",
] as const;
const COMPARATORS = {
  product: byString<InventoryRow>((r) => r.productTitle),
  sku: byString<InventoryRow>((r) => r.sku),
  on_hand: byNumber<InventoryRow>((r) => r.onHand),
  committed: byNumber<InventoryRow>((r) => r.reserved),
  available: byNumber<InventoryRow>((r) => r.available),
  incoming: byNumber<InventoryRow>((r) => r.incoming),
};

function guard(user: App.Locals["user"]) {
  if (!user) throw redirect(302, "/admin/login");
  if (!hasRole(user, "admin")) {
    throw error(403, "Only admins and super admins can manage stock.");
  }
  return user;
}

export const load: PageServerLoad = async ({ locals, platform, url }) => {
  const user = guard(locals.user);
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const query = parseInventoryQuery(url.searchParams);
  const page = parsePage(url.searchParams.get("page"));
  const { sort, dir } = parseSort(url, SORTABLE);
  const [all, owner, savedViews, locations] = await Promise.all([
    loadInventoryRows(env.DB, locals.locale ?? "en"),
    stockOwner(env.DB),
    listSavedViews(env.DB, user.id, "inventory"),
    listLocations(env.DB),
  ]);
  const matching = sortRows(
    filterInventoryRows(all, query),
    COMPARATORS,
    sort,
    dir,
  );
  // "Create PO for these" on the low / out of stock view (#368 part 4):
  // every matching row the shop manages itself, with a suggested qty
  // that brings it back to twice the low-stock line, net of Incoming.
  const reorder = query.stock
    ? matching
        .filter((r) => !r.managed)
        .slice(0, 200)
        .map((r) => ({
          variantId: r.variantId,
          locationId: r.locationId,
          qty: Math.max(
            1,
            LOW_STOCK_THRESHOLD * 2 - Math.max(r.available, 0) - r.incoming,
          ),
        }))
    : [];
  return {
    reorder,
    rows: matching.slice(
      (page - 1) * INVENTORY_PAGE_SIZE,
      page * INVENTORY_PAGE_SIZE,
    ),
    total: matching.length,
    page,
    pageSize: INVENTORY_PAGE_SIZE,
    counts: inventoryCounts(all),
    vendors: [
      ...new Set(all.map((r) => r.vendor).filter((v): v is string => !!v)),
    ].sort(),
    // Active locations, default first: the filter and the adjust dialog.
    locations: locations
      .filter((l) => l.active)
      .map((l) => ({ id: l.id, name: l.name, isDefault: l.isDefault })),
    lowStockThreshold: LOW_STOCK_THRESHOLD,
    reasons: ADJUST_REASONS,
    stockOwner: owner?.name ?? null,
    savedViews,
    sort,
    dir,
  };
};

export const actions: Actions = {
  adjust: async ({ request, locals, platform }) => {
    const user = guard(locals.user);
    const env = platform?.env;
    if (!env) return fail(503, { error: "unavailable" as const });
    const fd = await request.formData();
    const parsed = parseAdjust({
      variantId: fd.get("variantId"),
      locationId: fd.get("locationId"),
      mode: fd.get("mode"),
      qty: fd.get("qty"),
      reason: fd.get("reason"),
      note: fd.get("note"),
    });
    if (!parsed.ok) return fail(400, { error: parsed.error });
    const res = await adjustStock(
      {
        env,
        platform,
        content: locals.content,
        actorId: user.id,
        via: "admin",
      },
      parsed.input,
    );
    if (!res.ok) {
      return fail(res.error === "managed" ? 409 : 400, { error: res.error });
    }
    return { success: true, onHand: res.onHand, delta: res.delta };
  },

  bulk: async ({ request, locals, platform }) => {
    const user = guard(locals.user);
    const env = platform?.env;
    if (!env) return fail(503, { error: "unavailable" as const });
    const fd = await request.formData();
    const keys = parseBulkIds(fd);
    if (keys.length === 0)
      return fail(400, { error: "none_selected" as const });
    if (keys.length > BULK_ADJUST_MAX) {
      return fail(400, { error: "too_many" as const });
    }
    const parsed = parseAdjust({
      variantId: "bulk",
      mode: fd.get("mode"),
      qty: fd.get("qty"),
      reason: fd.get("reason"),
      note: fd.get("note"),
    });
    if (!parsed.ok) return fail(400, { error: parsed.error });
    const { mode, qty, reason, note } = parsed.input;
    const results = await adjustStockBulk(
      {
        env,
        platform,
        content: locals.content,
        actorId: user.id,
        via: "admin",
      },
      keys,
      { mode, qty, reason, note },
    );
    const failed = results.filter((r) => !r.ok).length;
    return { success: true, updated: results.length - failed, failed };
  },
};
