/**
 * /admin/shop/stock-counts — count what is on the shelf and set stock to
 * it (#368, part 5). Admin and super admin. Read-only while Tonbab owns
 * stock. Logic: $plugins/shop/stock-counts, $lib/server/shop/stock-ops-admin.
 */
import { fail, redirect } from "@sveltejs/kit";
import { parsePage } from "$lib/pagination";
import { stockOwner } from "$lib/server/connectors/tonbab";
import { listSavedViews } from "$lib/server/admin/saved-views";
import { loadPurchasableVariants } from "$lib/server/shop/purchasing-admin";
import { startStockCount } from "$lib/server/shop/stock-ops-admin";
import { stockOpsGuard } from "$lib/server/shop/stock-ops-guard";
import { listLocations } from "$plugins/shop/locations";
import {
  isCountStatus,
  listStockCounts,
  type CountListQuery,
} from "$plugins/shop/stock-counts";
import type { Actions, PageServerLoad } from "./$types";

const PAGE_SIZE = 50;

export const load: PageServerLoad = async ({ locals, platform, url }) => {
  const { user, env } = stockOpsGuard(locals, platform);
  const rawStatus = url.searchParams.get("status") ?? "";
  const query: CountListQuery = {
    status: isCountStatus(rawStatus) ? rawStatus : "",
    locationId: url.searchParams.get("location")?.slice(0, 64) || undefined,
    q: (url.searchParams.get("q") ?? "").trim().slice(0, 100) || undefined,
  };
  const page = parsePage(url.searchParams.get("page"));
  const [all, locations, owner, savedViews, variants] = await Promise.all([
    listStockCounts(env.DB, { ...query, status: "" }),
    listLocations(env.DB),
    stockOwner(env.DB),
    listSavedViews(env.DB, user.id, "stock-counts"),
    loadPurchasableVariants(env.DB, locals.locale ?? "en"),
  ]);
  const counts: Record<string, number> = { "": all.length };
  for (const c of all) counts[c.status] = (counts[c.status] ?? 0) + 1;
  const rows = query.status
    ? all.filter((c) => c.status === query.status)
    : all;
  const vendors = [
    ...new Set(variants.map((v) => v.vendor).filter((v): v is string => !!v)),
  ].sort((a, b) => a.localeCompare(b));
  return {
    counts,
    rows: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    total: rows.length,
    page,
    pageSize: PAGE_SIZE,
    locations: locations
      .filter((l) => l.active)
      .map((l) => ({ id: l.id, name: l.name, isDefault: l.isDefault })),
    vendors,
    variants: variants.map((v) => ({
      id: v.id,
      title: v.title,
      sku: v.sku,
      vendor: v.vendor,
      imageMediaId: v.imageMediaId,
    })),
    stockOwner: owner?.name ?? null,
    savedViews,
  };
};

export const actions: Actions = {
  start: async ({ request, locals, platform }) => {
    const { user, env } = stockOpsGuard(locals, platform);
    const fd = await request.formData();
    const kind = String(fd.get("kind") ?? "all");
    let variantIds: unknown;
    try {
      variantIds = JSON.parse(String(fd.get("variantIds") ?? "[]"));
    } catch {
      return fail(400, { error: "bad_scope" });
    }
    const res = await startStockCount(
      { d1: env.DB, actorId: user.id, via: "admin" },
      {
        locationId: fd.get("locationId"),
        scope: { kind, vendor: fd.get("vendor"), variantIds },
        notes: fd.get("notes"),
      },
    );
    if (!res.ok)
      return fail(res.error === "managed" ? 409 : 400, { error: res.error });
    throw redirect(303, `/admin/shop/stock-counts/${res.count.id}`);
  },
};
