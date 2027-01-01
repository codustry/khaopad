/**
 * /admin/shop/purchase-orders — stock you have ordered from suppliers
 * (#368, part 4). Admin and super admin. Open orders feed the Incoming
 * column on Products › Inventory. Read-only while Tonbab owns stock.
 * Logic: $plugins/shop/purchase-orders, $lib/server/shop/purchasing-admin.
 */
import { fail } from "@sveltejs/kit";
import { parsePage } from "$lib/pagination";
import { stockOwner } from "$lib/server/connectors/tonbab";
import { listSavedViews } from "$lib/server/admin/saved-views";
import { saveCostMethod } from "$lib/server/shop/purchasing-admin";
import {
  getCostMethod,
  isPoStatus,
  listPurchaseOrders,
  listSuppliers,
  type PoListQuery,
} from "$plugins/shop/purchase-orders";
import { purchasingGuard } from "./guard";
import type { Actions, PageServerLoad } from "./$types";

const PAGE_SIZE = 50;
const OPEN = new Set(["draft", "ordered", "partial"]);

export const load: PageServerLoad = async ({ locals, platform, url }) => {
  const { user, env } = purchasingGuard(locals, platform);
  const rawStatus = url.searchParams.get("status") ?? "";
  const query: PoListQuery = {
    status: rawStatus === "open" || isPoStatus(rawStatus) ? rawStatus : "",
    supplierId: url.searchParams.get("supplier")?.slice(0, 64) || undefined,
    q: (url.searchParams.get("q") ?? "").trim().slice(0, 100) || undefined,
  };
  const page = parsePage(url.searchParams.get("page"));
  const [all, suppliers, owner, costMethod, savedViews] = await Promise.all([
    // Status is filtered here, so the tabs can count every status.
    listPurchaseOrders(env.DB, { ...query, status: "" }),
    listSuppliers(env.DB),
    stockOwner(env.DB),
    getCostMethod(env.DB),
    listSavedViews(env.DB, user.id, "purchase-orders"),
  ]);
  const counts: Record<string, number> = { "": all.length, open: 0 };
  for (const o of all) {
    counts[o.status] = (counts[o.status] ?? 0) + 1;
    if (OPEN.has(o.status)) counts.open += 1;
  }
  const orders = query.status
    ? all.filter((o) =>
        query.status === "open"
          ? OPEN.has(o.status)
          : o.status === query.status,
      )
    : all;
  return {
    counts,
    rows: orders.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    total: orders.length,
    page,
    pageSize: PAGE_SIZE,
    suppliers: suppliers.map((s) => ({ id: s.id, name: s.name })),
    stockOwner: owner?.name ?? null,
    costMethod,
    savedViews,
  };
};

export const actions: Actions = {
  costMethod: async ({ request, locals, platform }) => {
    const { user, env } = purchasingGuard(locals, platform);
    const fd = await request.formData();
    const res = await saveCostMethod(
      { d1: env.DB, actorId: user.id, via: "admin" },
      fd.get("method"),
    );
    if (!res.ok) return fail(400, { error: res.error });
    return { success: true, method: res.method };
  },
};
