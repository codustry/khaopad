/**
 * /admin/shop/shipping/[zoneId]/methods/[methodId] — edit a shipping
 * method and its rate rows (#172). Saving replaces the rows in one
 * batch. Admin+, audit-logged with the before and after.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { logAudit } from "$lib/server/audit";
import {
  methodInputFromForm,
  requireShippingAdmin,
  shippingErrorMap,
} from "$lib/server/shop/shipping-form";
import { loadShippingConfig } from "$plugins/shop/shipping";
import {
  deleteMethod,
  updateMethod,
  validateMethod,
} from "$plugins/shop/shipping-admin";
import type { Actions, PageServerLoad } from "./$types";

async function methodOr404(d1: D1Database, zoneId: string, methodId: string) {
  const config = await loadShippingConfig(d1);
  const zone = config.zones.find((z) => z.id === zoneId);
  const method = config.methods.find(
    (m) => m.id === methodId && m.zoneId === zoneId,
  );
  if (!zone || !method) throw error(404, "Shipping method not found");
  const rates = config.rates
    .filter((r) => r.methodId === method.id)
    .sort(
      (a, b) =>
        (a.upperBoundGrams ?? a.upperBoundSatang ?? Infinity) -
        (b.upperBoundGrams ?? b.upperBoundSatang ?? Infinity),
    );
  return { zone, method, rates };
}

/** satang → "45.50" for a baht field; null → "". */
const baht = (s: number | null) =>
  s == null ? "" : (s / 100).toFixed(2).replace(/\.00$/, "");
const num = (n: number | null) => (n == null ? "" : String(n));

export const load: PageServerLoad = async ({ locals, platform, params }) => {
  requireShippingAdmin(locals);
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const { zone, method, rates } = await methodOr404(
    env.DB,
    params.zoneId,
    params.methodId,
  );
  return {
    zone: { id: zone.id, name: zone.name },
    method: {
      id: method.id,
      name: method.name,
      rateType: method.rateType,
      active: method.active,
      minWeight: num(method.minWeightGrams),
      maxWeight: num(method.maxWeightGrams),
      minSubtotal: baht(method.minSubtotalSatang),
      maxSubtotal: baht(method.maxSubtotalSatang),
      rates: rates.map((r) => ({
        bound:
          method.rateType === "weight_bracket"
            ? num(r.upperBoundGrams)
            : method.rateType === "flat"
              ? ""
              : baht(r.upperBoundSatang),
        amount: method.rateType === "free_over" ? "" : baht(r.amountSatang),
      })),
    },
  };
};

export const actions: Actions = {
  save: async ({ request, locals, platform, params }) => {
    const user = requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const { method, rates } = await methodOr404(
      env.DB,
      params.zoneId,
      params.methodId,
    );
    const input = methodInputFromForm(await request.formData());
    const result = validateMethod(input);
    if (!result.ok) {
      return fail(400, {
        values: input,
        errors: shippingErrorMap(result.errors),
      });
    }
    await updateMethod(env.DB, method.id, result.value);
    await logAudit(env.DB, user.id, "shipping.update", method.id, {
      method: true,
      zoneId: params.zoneId,
      ...result.value,
      before: {
        name: method.name,
        rateType: method.rateType,
        active: method.active,
        rates: rates.map(
          ({ upperBoundGrams, upperBoundSatang, amountSatang }) => ({
            upperBoundGrams,
            upperBoundSatang,
            amountSatang,
          }),
        ),
      },
    });
    return { saved: true };
  },

  delete: async ({ locals, platform, params }) => {
    const user = requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const { method } = await methodOr404(
      env.DB,
      params.zoneId,
      params.methodId,
    );
    await deleteMethod(env.DB, method.id);
    await logAudit(env.DB, user.id, "shipping.delete", method.id, {
      method: true,
      zoneId: params.zoneId,
      name: method.name,
      rateType: method.rateType,
    });
    throw redirect(303, `/admin/shop/shipping/${params.zoneId}?method=deleted`);
  },
};
