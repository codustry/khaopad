/**
 * Editing a v1 ("simple") discount code after it was created: its
 * value, schedule, limits and note. The code itself, its method and its
 * kind stay fixed, because redemptions and carts already refer to them.
 *
 * Pure: FormData in, a column patch (or the first problem) out, so the
 * rules are unit-tested without a database.
 */
import { parseBahtToSatang } from "$plugins/shop/money";
import { wallClockToIso } from "./promotion-form";

export type SimpleCodeKind = "percent" | "fixed_satang" | "free_shipping";

export type SimpleCodePatch = {
  valuePercent?: number;
  valueSatang?: number;
  startsAt: string | null;
  endsAt: string | null;
  maxRedemptions: number | null;
  maxPerCustomer: number | null;
  minOrderSatang: number | null;
  description: string | null;
};

export type SimpleCodeEditError =
  | "value_percent"
  | "value_baht"
  | "date"
  | "date_order"
  | "limit"
  | "min_order";

function str(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}

/** Blank = no limit; otherwise a whole number of at least 1. */
function limit(raw: string): number | null | undefined {
  if (!raw) return null;
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= 1 ? n : null;
}

export function parseSimpleCodeEdit(
  fd: FormData,
  kind: SimpleCodeKind,
):
  | { ok: true; patch: SimpleCodePatch }
  | { ok: false; error: SimpleCodeEditError } {
  const patch: SimpleCodePatch = {
    startsAt: null,
    endsAt: null,
    maxRedemptions: null,
    maxPerCustomer: null,
    minOrderSatang: null,
    description: str(fd, "description").slice(0, 200) || null,
  };

  if (kind === "percent") {
    const pct = Number(str(fd, "value_percent"));
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100)
      return { ok: false, error: "value_percent" };
    patch.valuePercent = pct;
  } else if (kind === "fixed_satang") {
    const satang = parseBahtToSatang(str(fd, "value_baht"));
    if (satang === null || satang <= 0)
      return { ok: false, error: "value_baht" };
    patch.valueSatang = satang;
  }

  const startsRaw = str(fd, "starts_at");
  const endsRaw = str(fd, "ends_at");
  patch.startsAt = startsRaw ? wallClockToIso(startsRaw) : null;
  patch.endsAt = endsRaw ? wallClockToIso(endsRaw) : null;
  if ((startsRaw && !patch.startsAt) || (endsRaw && !patch.endsAt))
    return { ok: false, error: "date" };
  if (patch.startsAt && patch.endsAt && patch.endsAt <= patch.startsAt)
    return { ok: false, error: "date_order" };

  const total = limit(str(fd, "max_redemptions"));
  const perCustomer = limit(str(fd, "max_per_customer"));
  if (total === undefined || perCustomer === undefined)
    return { ok: false, error: "limit" };
  patch.maxRedemptions = total;
  patch.maxPerCustomer = perCustomer;

  const minRaw = str(fd, "min_order_baht");
  if (minRaw) {
    const min = parseBahtToSatang(minRaw);
    if (min === null) return { ok: false, error: "min_order" };
    patch.minOrderSatang = min > 0 ? min : null;
  }
  return { ok: true, patch };
}
