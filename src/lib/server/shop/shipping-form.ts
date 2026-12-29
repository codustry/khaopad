/**
 * Glue between the shipping admin forms (#172) and the pure validation
 * in `$plugins/shop/shipping-admin`: reads FormData into inputs, gates
 * access like Discounts (admin and super admin), and turns error codes
 * into text in the admin's language.
 */
import { error, redirect } from "@sveltejs/kit";
import * as m from "$lib/paraglide/messages";
import { hasRole } from "$lib/server/auth/permissions";
import { readCodSettings, saveCodSettings } from "$plugins/shop/cod.server";
import type {
  MethodInput,
  ShippingFieldError,
  ZoneInput,
} from "$plugins/shop/shipping-admin";

/** Same gate as Discounts: shipping prices are money decisions. */
export function requireShippingAdmin(
  locals: App.Locals,
): NonNullable<App.Locals["user"]> {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "admin")) {
    throw error(403, "Only admins and super admins can manage shipping.");
  }
  return locals.user;
}

const str = (form: FormData, key: string) => String(form.get(key) ?? "");

export function zoneInputFromForm(form: FormData): ZoneInput {
  return {
    name: str(form, "name"),
    countries: str(form, "countries"),
    restOfWorld: form.get("restOfWorld") === "on",
  };
}

export function methodInputFromForm(form: FormData): MethodInput {
  const bounds = form.getAll("rateBound").map(String);
  const amounts = form.getAll("rateAmount").map(String);
  const n = Math.max(bounds.length, amounts.length);
  return {
    name: str(form, "name"),
    rateType: str(form, "rateType"),
    active: form.get("active") === "on",
    minWeight: str(form, "minWeight"),
    maxWeight: str(form, "maxWeight"),
    minSubtotal: str(form, "minSubtotal"),
    maxSubtotal: str(form, "maxSubtotal"),
    rates: Array.from({ length: n }, (_, i) => ({
      bound: bounds[i] ?? "",
      amount: amounts[i] ?? "",
    })),
  };
}

/** One error as text in the admin's language. */
export function shippingErrorText(e: ShippingFieldError): string {
  const p = e.params ?? {};
  switch (e.code) {
    case "name_required":
      return m.shop_shipadm_err_name();
    case "name_too_long":
      return m.shop_shipadm_err_name_long({ max: String(p.max) });
    case "countries_required":
      return m.shop_shipadm_err_countries();
    case "country_unknown":
      return m.shop_shipadm_err_country_unknown({ codes: String(p.codes) });
    case "country_taken":
      return p.code === "*"
        ? m.shop_shipadm_err_world_taken({ zone: String(p.zone) })
        : m.shop_shipadm_err_country_taken({
            code: String(p.code),
            zone: String(p.zone),
          });
    case "rate_type_invalid":
      return m.shop_shipadm_err_rate_type();
    case "number_invalid":
      return m.shop_shipadm_err_grams();
    case "money_invalid":
      return m.shop_shipadm_err_money();
    case "min_over_max":
      return m.shop_shipadm_err_min_max();
    case "rates_required":
      return m.shop_shipadm_err_rates_required();
    case "rates_too_many":
      return m.shop_shipadm_err_rates_many({ max: String(p.max) });
    case "flat_one_row":
      return m.shop_shipadm_err_flat_one();
    case "free_over_one_threshold":
      return m.shop_shipadm_err_free_one();
    case "threshold_required":
      return m.shop_shipadm_err_threshold();
    case "bound_required":
      return m.shop_shipadm_err_bound_required();
    case "bound_invalid":
      return m.shop_shipadm_err_bound_invalid();
    case "bounds_not_ascending":
      return m.shop_shipadm_err_ascending();
    case "amount_invalid":
      return m.shop_shipadm_err_amount();
  }
}

/** Field → message, for inline errors next to each control. */
export function shippingErrorMap(
  errors: ShippingFieldError[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of errors) out[e.field] ??= shippingErrorText(e);
  return out;
}

/**
 * Cash on delivery can be limited to zones (Payments). A deleted zone's
 * id is dropped from that list. When it was the only zone ticked, an
 * empty list would mean "every zone" and widen COD to the whole world,
 * so COD is switched off instead and the caller tells the admin.
 */
export async function removeZoneFromCod(
  d1: D1Database,
  zoneId: string,
): Promise<"removed" | "cod_disabled" | null> {
  const cod = await readCodSettings(d1);
  if (!cod.allowedZones.includes(zoneId)) return null;
  const allowedZones = cod.allowedZones.filter((z) => z !== zoneId);
  const disable = allowedZones.length === 0 && cod.enabled;
  await saveCodSettings(d1, {
    ...cod,
    enabled: disable ? false : cod.enabled,
    allowedZones,
  });
  return disable ? "cod_disabled" : "removed";
}
