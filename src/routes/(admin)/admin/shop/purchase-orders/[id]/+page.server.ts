/**
 * /admin/shop/purchase-orders/[id] — one purchase order (#368, part 4).
 *
 * A draft is edited in place and then marked as ordered. An open order
 * is received here (all or part), which books `po_receive` movements at
 * its location and updates each variant's cost. Close stops waiting for
 * the rest; cancel works until something arrives. Read-only while
 * Tonbab owns stock.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { stockOwner } from "$lib/server/connectors/tonbab";
import {
  movePurchaseOrder,
  receiveStock,
  removePurchaseOrder,
  savePurchaseOrder,
} from "$lib/server/shop/purchasing-admin";
import {
  getCostMethod,
  getPurchaseOrder,
  getSupplier,
  PO_TRANSITIONS,
} from "$plugins/shop/purchase-orders";
import { purchasingGuard } from "../guard";
import { purchaseOrderFormData, readPoForm } from "../form-data";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform, params }) => {
  const { env } = purchasingGuard(locals, platform);
  const po = await getPurchaseOrder(env.DB, params.id);
  if (!po) throw error(404, "Purchase order not found");
  const [owner, form, supplier, costMethod] = await Promise.all([
    stockOwner(env.DB),
    purchaseOrderFormData(env.DB, locals.locale ?? "en"),
    po.supplierId ? getSupplier(env.DB, po.supplierId) : null,
    getCostMethod(env.DB),
  ]);
  return {
    po,
    supplier,
    costMethod,
    transitions: PO_TRANSITIONS[po.status],
    stockOwner: owner?.name ?? null,
    ...form,
  };
};

function fails(error: string) {
  return fail(error === "managed" ? 409 : 400, { error });
}

export const actions: Actions = {
  save: async ({ request, locals, platform, params }) => {
    const { user, env } = purchasingGuard(locals, platform);
    const raw = readPoForm(await request.formData());
    if (raw.lines === null) return fails("bad_line");
    const res = await savePurchaseOrder(
      { d1: env.DB, actorId: user.id, via: "admin" },
      params.id,
      raw,
    );
    if (!res.ok) return fails(res.error);
    return { success: true };
  },
  transition: async ({ request, locals, platform, params }) => {
    const { user, env } = purchasingGuard(locals, platform);
    const to = String((await request.formData()).get("to") ?? "");
    if (to !== "ordered" && to !== "closed" && to !== "cancelled")
      return fails("bad_transition");
    const res = await movePurchaseOrder(
      { d1: env.DB, actorId: user.id, via: "admin" },
      params.id,
      to,
    );
    if (!res.ok) return fails(res.error);
    return { success: true, status: res.order.status };
  },
  remove: async ({ locals, platform, params }) => {
    const { user, env } = purchasingGuard(locals, platform);
    const res = await removePurchaseOrder(
      { d1: env.DB, actorId: user.id, via: "admin" },
      params.id,
    );
    if (!res.ok) return fails(res.error);
    throw redirect(303, "/admin/shop/purchase-orders");
  },
  receive: async ({ request, locals, platform, params }) => {
    const { user, env } = purchasingGuard(locals, platform);
    const fd = await request.formData();
    let lines: Array<{ lineId: string; qty: number }>;
    try {
      const parsed = JSON.parse(String(fd.get("lines") ?? "[]")) as unknown;
      if (!Array.isArray(parsed)) return fails("bad_line");
      lines = parsed.map((l) => ({
        lineId: String((l as { lineId?: unknown }).lineId ?? ""),
        qty: Number((l as { qty?: unknown }).qty),
      }));
    } catch {
      return fails("bad_line");
    }
    const note = String(fd.get("note") ?? "").trim() || null;
    const res = await receiveStock(
      {
        d1: env.DB,
        actorId: user.id,
        via: "admin",
        env,
        platform,
        content: locals.content,
      },
      params.id,
      lines,
      note,
    );
    if (!res.ok) return fails(res.error);
    return { success: true, units: res.units, status: res.order.status };
  },
};
