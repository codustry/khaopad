/**
 * /admin/shop/shipping — shipping zones, in match order, plus a rate
 * tester (#172).
 *
 * Admin+ (same gate as Discounts). Lives in the Settings hub beside
 * Payments, as Shopify keeps Shipping and delivery under Settings.
 *
 * The tester calls `quoteShipping()`, the function checkout/start and
 * the cart call, so what it shows is what a customer would be offered.
 */
import { error, fail } from "@sveltejs/kit";
import { logAudit } from "$lib/server/audit";
import { requireShippingAdmin } from "$lib/server/shop/shipping-form";
import { loadShippingConfig, quoteShipping } from "$plugins/shop/shipping";
import {
  ANY_COUNTRY,
  moveZone,
  shippingHealth,
  zoneCountryCodes,
} from "$plugins/shop/shipping-admin";
import { parseBahtToSatang } from "$plugins/shop/money";
import { COUNTRY_CODES } from "$lib/shop/countries";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform }) => {
  requireShippingAdmin(locals);
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const config = await loadShippingConfig(env.DB);
  const health = shippingHealth(config);
  const rated = new Set(config.rates.map((r) => r.methodId));
  return {
    health,
    zones: config.zones.map((z) => {
      const methods = config.methods.filter((m) => m.zoneId === z.id);
      return {
        id: z.id,
        name: z.name,
        countryCodes: zoneCountryCodes(z),
        methodCount: methods.length,
        liveCount: methods.filter((m) => m.active && rated.has(m.id)).length,
        issue: health.zoneIssues[z.id] ?? null,
      };
    }),
  };
};

export const actions: Actions = {
  /** Move a zone one step in match order (renumbers every zone). */
  moveZone: async ({ request, locals, platform }) => {
    const user = requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const form = await request.formData();
    const id = String(form.get("id") ?? "");
    const direction = form.get("direction") === "down" ? "down" : "up";
    const { zones } = await loadShippingConfig(env.DB);
    if (!(await moveZone(env.DB, zones, id, direction)))
      return fail(400, { moved: false });
    await logAudit(env.DB, user.id, "shipping.update", id, {
      zone: true,
      move: direction,
    });
    return { moved: true };
  },

  /** Rate tester: the quotes checkout would offer for this cart. */
  test: async ({ request, locals, platform }) => {
    requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const form = await request.formData();
    const country = String(form.get("country") ?? "")
      .trim()
      .toUpperCase();
    const weightRaw = String(form.get("weight") ?? "")
      .trim()
      .replace(/,/g, "");
    const subtotalRaw = String(form.get("subtotal") ?? "")
      .trim()
      .replace(/,/g, "");
    const weight =
      weightRaw === "" ? 0 : /^\d+$/.test(weightRaw) ? Number(weightRaw) : null;
    const subtotal = subtotalRaw === "" ? 0 : parseBahtToSatang(subtotalRaw);
    const input = { country, weight: weightRaw, subtotal: subtotalRaw };
    if (!COUNTRY_CODES.includes(country) || country === ANY_COUNTRY) {
      return fail(400, { test: { input, error: "country" as const } });
    }
    if (weight === null)
      return fail(400, { test: { input, error: "weight" as const } });
    if (subtotal === null)
      return fail(400, { test: { input, error: "subtotal" as const } });
    const quotes = await quoteShipping(env.DB, {
      countryCode: country,
      totalWeightGrams: weight,
      subtotalSatang: subtotal,
    });
    return { test: { input, quotes } };
  },
};
