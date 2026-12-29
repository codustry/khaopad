/**
 * /admin/shop/shipping/[zoneId] — one zone: its name and countries, and
 * its methods in the order checkout lists them (#172). Admin+,
 * audit-logged.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { logAudit } from "$lib/server/audit";
import {
  removeZoneFromCod,
  requireShippingAdmin,
  shippingErrorMap,
  zoneInputFromForm,
} from "$lib/server/shop/shipping-form";
import { loadShippingConfig } from "$plugins/shop/shipping";
import {
  ANY_COUNTRY,
  deleteMethod,
  deleteZone,
  moveMethod,
  setMethodActive,
  shippingHealth,
  updateZone,
  validateZone,
  zoneCountryCodes,
} from "$plugins/shop/shipping-admin";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform, params }) => {
  requireShippingAdmin(locals);
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const config = await loadShippingConfig(env.DB);
  const zone = config.zones.find((z) => z.id === params.zoneId);
  if (!zone) throw error(404, "Shipping zone not found");
  const codes = zoneCountryCodes(zone);
  return {
    zone: {
      id: zone.id,
      name: zone.name,
      countries: codes.filter((c) => c !== ANY_COUNTRY).join(", "),
      restOfWorld: codes.includes(ANY_COUNTRY),
    },
    issue: shippingHealth(config).zoneIssues[zone.id] ?? null,
    methods: config.methods
      .filter((m) => m.zoneId === zone.id)
      .sort((a, b) => a.position - b.position)
      .map((m) => ({
        id: m.id,
        name: m.name,
        rateType: m.rateType,
        active: m.active,
        rates: config.rates
          .filter((r) => r.methodId === m.id)
          .map((r) => ({
            upperBoundGrams: r.upperBoundGrams,
            upperBoundSatang: r.upperBoundSatang,
            amountSatang: r.amountSatang,
          })),
      })),
  };
};

async function methodInZone(d1: D1Database, zoneId: string, methodId: string) {
  const config = await loadShippingConfig(d1);
  const method = config.methods.find(
    (m) => m.id === methodId && m.zoneId === zoneId,
  );
  if (!method) throw error(404, "Shipping method not found");
  return { config, method };
}

export const actions: Actions = {
  save: async ({ request, locals, platform, params }) => {
    const user = requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const form = await request.formData();
    const input = zoneInputFromForm(form);
    const { zones } = await loadShippingConfig(env.DB);
    const zone = zones.find((z) => z.id === params.zoneId);
    if (!zone) throw error(404, "Shipping zone not found");
    const result = validateZone(
      input,
      zones.filter((z) => z.id !== zone.id),
    );
    if (!result.ok) {
      return fail(400, {
        values: input,
        errors: shippingErrorMap(result.errors),
      });
    }
    await updateZone(env.DB, zone.id, result.value);
    await logAudit(env.DB, user.id, "shipping.update", zone.id, {
      zone: true,
      name: result.value.name,
      countryCodes: result.value.countryCodes,
      before: { name: zone.name, countryCodes: zoneCountryCodes(zone) },
    });
    return { saved: true };
  },

  deleteZone: async ({ locals, platform, params }) => {
    const user = requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const config = await loadShippingConfig(env.DB);
    const zone = config.zones.find((z) => z.id === params.zoneId);
    if (!zone) throw error(404, "Shipping zone not found");
    await deleteZone(env.DB, zone.id);
    const cod = await removeZoneFromCod(env.DB, zone.id);
    await logAudit(env.DB, user.id, "shipping.delete", zone.id, {
      zone: true,
      name: zone.name,
      countryCodes: zoneCountryCodes(zone),
      methods: config.methods.filter((m) => m.zoneId === zone.id).length,
      cod,
    });
    throw redirect(
      303,
      `/admin/shop/shipping?deleted=1${cod === "cod_disabled" ? "&cod=off" : ""}`,
    );
  },

  moveMethod: async ({ request, locals, platform, params }) => {
    const user = requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const form = await request.formData();
    const id = String(form.get("id") ?? "");
    const direction = form.get("direction") === "down" ? "down" : "up";
    const { config } = await methodInZone(env.DB, params.zoneId, id);
    if (!(await moveMethod(env.DB, config.methods, id, direction)))
      return fail(400, { moved: false });
    await logAudit(env.DB, user.id, "shipping.update", id, {
      method: true,
      move: direction,
    });
    return { moved: true };
  },

  toggleMethod: async ({ request, locals, platform, params }) => {
    const user = requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const form = await request.formData();
    const id = String(form.get("id") ?? "");
    const active = form.get("active") === "true";
    await methodInZone(env.DB, params.zoneId, id);
    await setMethodActive(env.DB, id, active);
    await logAudit(env.DB, user.id, "shipping.update", id, {
      method: true,
      active,
    });
    return { toggled: true };
  },

  deleteMethod: async ({ request, locals, platform, params }) => {
    const user = requireShippingAdmin(locals);
    const env = platform?.env;
    if (!env) throw error(503, "Platform not ready");
    const form = await request.formData();
    const id = String(form.get("id") ?? "");
    const { method } = await methodInZone(env.DB, params.zoneId, id);
    await deleteMethod(env.DB, id);
    await logAudit(env.DB, user.id, "shipping.delete", id, {
      method: true,
      zoneId: params.zoneId,
      name: method.name,
      rateType: method.rateType,
    });
    return { deleted: true };
  },
};
