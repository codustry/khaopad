/**
 * One-line descriptions of a shipping method's rates, for the zone page
 * and the method editor (#172). Client-safe: messages and formatting only.
 */
import * as m from "$lib/paraglide/messages";
import { formatMoney, type FormatLocale } from "$lib/i18n/format";

export type RateLike = {
  upperBoundGrams: number | null;
  upperBoundSatang: number | null;
  amountSatang: number;
};

export function rateTypeLabel(type: string): string {
  switch (type) {
    case "flat":
      return m.shop_shipadm_type_flat();
    case "weight_bracket":
      return m.shop_shipadm_type_weight();
    case "price_bracket":
      return m.shop_shipadm_type_price();
    case "free_over":
      return m.shop_shipadm_type_free_over();
    default:
      return type;
  }
}

export function rateTypeHelp(type: string): string {
  switch (type) {
    case "flat":
      return m.shop_shipadm_type_flat_help();
    case "weight_bracket":
      return m.shop_shipadm_type_weight_help();
    case "price_bracket":
      return m.shop_shipadm_type_price_help();
    case "free_over":
      return m.shop_shipadm_type_free_over_help();
    default:
      return "";
  }
}

export function money(satang: number, locale: FormatLocale): string {
  return satang === 0 ? m.shop_shipadm_free() : formatMoney(satang, locale);
}

export function grams(n: number, locale: FormatLocale): string {
  return `${new Intl.NumberFormat(locale === "th" ? "th-TH" : "en-US").format(n)} ${m.shop_shipadm_unit_grams()}`;
}

/** "฿50", "Free over ฿1,500.00", "3 tiers · ฿40.00–฿120.00". */
export function rateSummary(
  rateType: string,
  rates: RateLike[],
  locale: FormatLocale,
): string {
  if (rates.length === 0) return m.shop_shipadm_no_rates();
  if (rateType === "flat") return money(rates[0].amountSatang, locale);
  if (rateType === "free_over") {
    const t = rates[0].upperBoundSatang;
    return t
      ? m.shop_shipadm_free_over_summary({ amount: formatMoney(t, locale) })
      : m.shop_shipadm_no_rates();
  }
  const amounts = rates.map((r) => r.amountSatang);
  const lo = Math.min(...amounts);
  const hi = Math.max(...amounts);
  const range =
    lo === hi ? money(lo, locale) : `${money(lo, locale)}–${money(hi, locale)}`;
  return m.shop_shipadm_tiers_summary({ count: String(rates.length), range });
}
