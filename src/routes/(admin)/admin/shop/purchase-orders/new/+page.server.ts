/**
 * /admin/shop/purchase-orders/new — start a purchase order as a draft
 * (#368, part 4). `?lines=variantId:qty,…` prefills lines ("Create PO
 * for these" on Products › Inventory); `?location=` the destination.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { stockOwner } from "$lib/server/connectors/tonbab";
import {
  parsePrefillLines,
  savePurchaseOrder,
} from "$lib/server/shop/purchasing-admin";
import { purchasingGuard } from "../guard";
import { purchaseOrderFormData, readPoForm } from "../form-data";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform, url }) => {
  const { env } = purchasingGuard(locals, platform);
  const owner = await stockOwner(env.DB);
  if (owner) throw redirect(303, "/admin/shop/purchase-orders");
  const form = await purchaseOrderFormData(env.DB, locals.locale ?? "en");
  const known = new Map(form.variants.map((v) => [v.id, v]));
  const location = url.searchParams.get("location");
  return {
    ...form,
    initial: {
      supplierId: url.searchParams.get("supplier") ?? "",
      locationId:
        location && form.locations.some((l) => l.id === location)
          ? location
          : (form.locations.find((l) => l.isDefault)?.id ??
            form.locations[0]?.id ??
            ""),
      expectedAt: "",
      reference: "",
      notes: "",
      lines: parsePrefillLines(url.searchParams.get("lines"), known),
    },
  };
};

export const actions: Actions = {
  save: async ({ request, locals, platform }) => {
    const { user, env } = purchasingGuard(locals, platform);
    const fd = await request.formData();
    const raw = readPoForm(fd);
    if (raw.lines === null) return fail(400, { error: "bad_line" });
    const res = await savePurchaseOrder(
      { d1: env.DB, actorId: user.id, via: "admin" },
      null,
      raw,
    );
    if (!res.ok)
      return fail(res.error === "managed" ? 409 : 400, { error: res.error });
    if (!res.order) throw error(500);
    throw redirect(
      303,
      `/admin/shop/purchase-orders/${res.order.id}?created=1`,
    );
  },
};
