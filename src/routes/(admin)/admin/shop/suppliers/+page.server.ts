/**
 * /admin/shop/suppliers — who you buy stock from (#368, part 4): Thai
 * tax ID and branch, contact, address and payment terms. A supplier a
 * purchase order names is switched off, not deleted. Admin and super
 * admin; read-only while Tonbab owns stock.
 */
import { fail } from "@sveltejs/kit";
import { stockOwner } from "$lib/server/connectors/tonbab";
import {
  removeSupplier,
  saveSupplier,
} from "$lib/server/shop/purchasing-admin";
import { listSuppliers } from "$plugins/shop/purchase-orders";
import { purchasingGuard } from "../purchase-orders/guard";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform }) => {
  const { env } = purchasingGuard(locals, platform);
  const [suppliers, owner, counts] = await Promise.all([
    listSuppliers(env.DB),
    stockOwner(env.DB),
    env.DB.prepare(
      `SELECT supplier_id AS id, COUNT(*) AS n,
              SUM(CASE WHEN status IN ('ordered', 'partial') THEN 1 ELSE 0 END) AS open
       FROM shop_purchase_orders WHERE supplier_id IS NOT NULL GROUP BY supplier_id`,
    ).all<{ id: string; n: number; open: number }>(),
  ]);
  const byId = new Map((counts.results ?? []).map((c) => [c.id, c]));
  return {
    suppliers: suppliers.map((s) => ({
      ...s,
      orders: byId.get(s.id)?.n ?? 0,
      openOrders: byId.get(s.id)?.open ?? 0,
    })),
    stockOwner: owner?.name ?? null,
  };
};

const FIELDS = [
  "name",
  "taxId",
  "branch",
  "contactName",
  "email",
  "phone",
  "line1",
  "line2",
  "district",
  "province",
  "postcode",
  "paymentTerms",
  "notes",
] as const;

export const actions: Actions = {
  save: async ({ request, locals, platform }) => {
    const { user, env } = purchasingGuard(locals, platform);
    const fd = await request.formData();
    const id = String(fd.get("id") ?? "") || null;
    const raw: Record<string, unknown> = {};
    for (const k of FIELDS) raw[k] = fd.get(k);
    raw.active = fd.get("active") === "on";
    const res = await saveSupplier(
      { d1: env.DB, actorId: user.id, via: "admin" },
      id,
      raw,
    );
    if (!res.ok) return fail(400, { error: res.error });
    return { success: true, created: res.created };
  },
  remove: async ({ request, locals, platform }) => {
    const { user, env } = purchasingGuard(locals, platform);
    const id = String((await request.formData()).get("id") ?? "");
    const res = await removeSupplier(
      { d1: env.DB, actorId: user.id, via: "admin" },
      id,
    );
    if (!res.ok) return fail(400, { error: res.error });
    return { success: true };
  },
};
