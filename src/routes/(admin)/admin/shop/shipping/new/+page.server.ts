/**
 * /admin/shop/shipping/new — add a shipping zone (#172). The first zone
 * of a store starts as Thailand (TH): Khao Pad stores are Thai-first.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { logAudit } from "$lib/server/audit";
import {
  requireShippingAdmin,
  shippingErrorMap,
  zoneInputFromForm,
} from "$lib/server/shop/shipping-form";
import { loadShippingConfig } from "$plugins/shop/shipping";
import {
  createZone,
  validateZone,
  zoneCountryCodes,
} from "$plugins/shop/shipping-admin";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform }) => {
  requireShippingAdmin(locals);
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const { zones } = await loadShippingConfig(env.DB);
  const thTaken = zones.some((z) => zoneCountryCodes(z).includes("TH"));
  return { firstZone: zones.length === 0, suggestTh: !thTaken };
};

export const actions: Actions = {
  default: async ({ request, locals, platform }) => {
    const user = requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const form = await request.formData();
    const input = zoneInputFromForm(form);
    const { zones } = await loadShippingConfig(env.DB);
    const result = validateZone(input, zones);
    if (!result.ok) {
      return fail(400, {
        values: input,
        errors: shippingErrorMap(result.errors),
      });
    }
    const id = await createZone(env.DB, result.value);
    await logAudit(env.DB, user.id, "shipping.create", id, {
      zone: true,
      name: result.value.name,
      countryCodes: result.value.countryCodes,
    });
    throw redirect(303, `/admin/shop/shipping/${id}?created=1`);
  },
};
