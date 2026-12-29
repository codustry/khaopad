/**
 * /admin/shop/shipping/[zoneId]/methods/new — add a shipping method to a
 * zone (#172). Admin+, audit-logged.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { logAudit } from "$lib/server/audit";
import {
  methodInputFromForm,
  requireShippingAdmin,
  shippingErrorMap,
} from "$lib/server/shop/shipping-form";
import { loadShippingConfig } from "$plugins/shop/shipping";
import { createMethod, validateMethod } from "$plugins/shop/shipping-admin";
import type { Actions, PageServerLoad } from "./$types";

async function zoneOr404(d1: D1Database, zoneId: string) {
  const { zones } = await loadShippingConfig(d1);
  const zone = zones.find((z) => z.id === zoneId);
  if (!zone) throw error(404, "Shipping zone not found");
  return zone;
}

export const load: PageServerLoad = async ({ locals, platform, params }) => {
  requireShippingAdmin(locals);
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const zone = await zoneOr404(env.DB, params.zoneId);
  return { zone: { id: zone.id, name: zone.name } };
};

export const actions: Actions = {
  default: async ({ request, locals, platform, params }) => {
    const user = requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const zone = await zoneOr404(env.DB, params.zoneId);
    const input = methodInputFromForm(await request.formData());
    const result = validateMethod(input);
    if (!result.ok) {
      return fail(400, {
        values: input,
        errors: shippingErrorMap(result.errors),
      });
    }
    const id = await createMethod(env.DB, zone.id, result.value);
    await logAudit(env.DB, user.id, "shipping.create", id, {
      method: true,
      zoneId: zone.id,
      ...result.value,
    });
    throw redirect(303, `/admin/shop/shipping/${zone.id}?method=created`);
  },
};
