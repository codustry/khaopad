/**
 * Shipping setup for the admin (#172): validation and writes for the
 * zones / methods / rates that `quoteShipping()` reads (migration 0015).
 *
 * The read model stays in `shipping.ts`; nothing here changes how a
 * quote is computed. This module only makes sure what the admin saves
 * is something the quote engine reads the way the operator meant:
 *
 * - flat: exactly one rate row, amount only.
 * - free_over: exactly one row, threshold in `upper_bound_satang`, amount
 *   0. A threshold in the wrong column silently gave away free shipping
 *   when this was set up by hand (the issue's example).
 * - weight_bracket / price_bracket: upper bounds strictly ascending; only
 *   the last row may leave its bound empty ("and above"). A bracket
 *   starts where the one before it ends, so ascending bounds are exactly
 *   "no gaps, no overlaps".
 * - Zone countries are ISO 3166-1 alpha-2 codes, or "*" for every other
 *   country. A country may sit in one zone only: the engine picks the
 *   first zone by priority, so a second listing would never be used.
 *
 * Validation is pure and returns error codes, not text, so the server
 * route renders them in the admin's language and the tests stay
 * language-free. Money arrives as baht strings and leaves as satang.
 */
import { nanoid } from "nanoid";
import { COUNTRY_CODES } from "$lib/shop/countries";
import { parseBahtToSatang } from "./money";
import type { ShippingConfig } from "./shipping";
import type {
  ShopShippingMethod,
  ShopShippingZone,
} from "./schema-shipping-tax";

export const RATE_TYPES = [
  "flat",
  "weight_bracket",
  "price_bracket",
  "free_over",
] as const;
export type RateType = (typeof RATE_TYPES)[number];

/** "Every other country": the fallback zone marker the engine reads. */
export const ANY_COUNTRY = "*";

export const SHIPPING_LIMITS = {
  nameMax: 80,
  /** Rate rows per method. A courier price card has ten tiers at most. */
  maxRates: 50,
  /** 1,000,000 baht. Above this a typo is far likelier than a price. */
  maxAmountSatang: 100_000_000,
  /** 1,000 kg. */
  maxGrams: 1_000_000,
} as const;

export type ShippingErrorCode =
  | "name_required"
  | "name_too_long"
  | "countries_required"
  | "country_unknown"
  | "country_taken"
  | "rate_type_invalid"
  | "number_invalid"
  | "money_invalid"
  | "min_over_max"
  | "rates_required"
  | "rates_too_many"
  | "flat_one_row"
  | "free_over_one_threshold"
  | "threshold_required"
  | "bound_required"
  | "bound_invalid"
  | "bounds_not_ascending"
  | "amount_invalid";

export type ShippingFieldError = {
  /** Form field the error belongs to: `name`, `countries`, `rate.2.bound`… */
  field: string;
  code: ShippingErrorCode;
  params?: Record<string, string | number>;
};

export type Validated<T> =
  { ok: true; value: T } | { ok: false; errors: ShippingFieldError[] };

// ─── Zones ──────────────────────────────────────────────────

export type ZoneInput = {
  name: string;
  /** Free text: "TH", "th, la kh"… Commas, spaces and new lines split. */
  countries: string;
  /** Adds "*" (every country no other zone lists). */
  restOfWorld: boolean;
};

export type ZoneDraft = { name: string; countryCodes: string[] };

const KNOWN = new Set(COUNTRY_CODES);

/** Split typed country codes, upper-cased and de-duplicated, in order. */
export function parseCountryCodes(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const code = part.trim().toUpperCase();
    if (code && !out.includes(code)) out.push(code);
  }
  return out;
}

/** The zone's stored JSON array, tolerant of a hand-written bad row. */
export function zoneCountryCodes(
  zone: Pick<ShopShippingZone, "countryCodes">,
): string[] {
  try {
    const v: unknown = JSON.parse(zone.countryCodes);
    return Array.isArray(v)
      ? v.filter((c): c is string => typeof c === "string")
      : [];
  } catch {
    return [];
  }
}

/**
 * Validate a zone. `others` are the other zones (not the one being
 * edited), used to refuse a country another zone already lists.
 */
export function validateZone(
  input: ZoneInput,
  others: ReadonlyArray<Pick<ShopShippingZone, "id" | "name" | "countryCodes">>,
): Validated<ZoneDraft> {
  const errors: ShippingFieldError[] = [];
  const name = input.name.trim();
  if (!name) errors.push({ field: "name", code: "name_required" });
  else if (name.length > SHIPPING_LIMITS.nameMax)
    errors.push({
      field: "name",
      code: "name_too_long",
      params: { max: SHIPPING_LIMITS.nameMax },
    });

  const typed = parseCountryCodes(input.countries).filter(
    (c) => c !== ANY_COUNTRY,
  );
  const unknown = typed.filter((c) => !KNOWN.has(c));
  const codes = [...typed];
  if (
    input.restOfWorld ||
    parseCountryCodes(input.countries).includes(ANY_COUNTRY)
  )
    codes.push(ANY_COUNTRY);

  if (unknown.length > 0) {
    errors.push({
      field: "countries",
      code: "country_unknown",
      params: { codes: unknown.join(", ") },
    });
  } else if (codes.length === 0) {
    errors.push({ field: "countries", code: "countries_required" });
  } else {
    for (const other of others) {
      const theirs = zoneCountryCodes(other);
      const clash = codes.find((c) => theirs.includes(c));
      if (clash) {
        errors.push({
          field: "countries",
          code: "country_taken",
          params: { code: clash, zone: other.name },
        });
        break;
      }
    }
  }

  return errors.length
    ? { ok: false, errors }
    : { ok: true, value: { name, countryCodes: codes } };
}

// ─── Methods + rates ────────────────────────────────────────

export type RateRowInput = { bound: string; amount: string };

export type MethodInput = {
  name: string;
  rateType: string;
  active: boolean;
  minWeight: string;
  maxWeight: string;
  minSubtotal: string;
  maxSubtotal: string;
  /** flat: one row (amount). free_over: one row (bound = threshold). */
  rates: RateRowInput[];
};

export type RateDraft = {
  upperBoundGrams: number | null;
  upperBoundSatang: number | null;
  amountSatang: number;
};

export type MethodDraft = {
  name: string;
  rateType: RateType;
  active: boolean;
  minWeightGrams: number | null;
  maxWeightGrams: number | null;
  minSubtotalSatang: number | null;
  maxSubtotalSatang: number | null;
  rates: RateDraft[];
};

function isRateType(v: string): v is RateType {
  return (RATE_TYPES as readonly string[]).includes(v);
}

/** "" → null (no bound); a whole number of grams; or undefined = invalid. */
function gramsOrNull(raw: string): number | null | undefined {
  const s = raw.trim().replace(/,/g, "");
  if (!s) return null;
  if (!/^\d+$/.test(s)) return undefined;
  const n = Number(s);
  return n <= SHIPPING_LIMITS.maxGrams ? n : undefined;
}

/** "" → null; baht with up to 2 decimals → satang; or undefined = invalid. */
function satangOrNull(raw: string): number | null | undefined {
  const s = raw.trim().replace(/,/g, "");
  if (!s) return null;
  const n = parseBahtToSatang(s);
  if (n === null || n > SHIPPING_LIMITS.maxAmountSatang) return undefined;
  return n;
}

export function validateMethod(input: MethodInput): Validated<MethodDraft> {
  const errors: ShippingFieldError[] = [];
  const name = input.name.trim();
  if (!name) errors.push({ field: "name", code: "name_required" });
  else if (name.length > SHIPPING_LIMITS.nameMax)
    errors.push({
      field: "name",
      code: "name_too_long",
      params: { max: SHIPPING_LIMITS.nameMax },
    });

  const rateType = input.rateType;
  if (!isRateType(rateType)) {
    errors.push({ field: "rateType", code: "rate_type_invalid" });
    return { ok: false, errors };
  }

  // Conditions: when this method is offered at all.
  const minW = gramsOrNull(input.minWeight);
  const maxW = gramsOrNull(input.maxWeight);
  const minS = satangOrNull(input.minSubtotal);
  const maxS = satangOrNull(input.maxSubtotal);
  if (minW === undefined)
    errors.push({ field: "minWeight", code: "number_invalid" });
  if (maxW === undefined)
    errors.push({ field: "maxWeight", code: "number_invalid" });
  if (minS === undefined)
    errors.push({ field: "minSubtotal", code: "money_invalid" });
  if (maxS === undefined)
    errors.push({ field: "maxSubtotal", code: "money_invalid" });
  if (minW != null && maxW != null && minW > maxW)
    errors.push({ field: "maxWeight", code: "min_over_max" });
  if (minS != null && maxS != null && minS > maxS)
    errors.push({ field: "maxSubtotal", code: "min_over_max" });

  const rates = validateRates(rateType, input.rates, errors);

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      rateType,
      active: input.active,
      minWeightGrams: minW ?? null,
      maxWeightGrams: maxW ?? null,
      minSubtotalSatang: minS ?? null,
      maxSubtotalSatang: maxS ?? null,
      rates,
    },
  };
}

function validateRates(
  rateType: RateType,
  raw: RateRowInput[],
  errors: ShippingFieldError[],
): RateDraft[] {
  // A row the operator left completely empty is not a row.
  // Errors keep the row's index as the form sent it.
  const rows = raw
    .map((r, at) => ({ ...r, at }))
    .filter((r) => r.bound.trim() !== "" || r.amount.trim() !== "");

  if (rateType === "flat") {
    if (rows.length !== 1) {
      errors.push({
        field: "rates",
        code: rows.length ? "flat_one_row" : "rates_required",
      });
      return [];
    }
    const amount = satangOrNull(rows[0].amount);
    if (amount == null) {
      errors.push({
        field: `rate.${rows[0].at}.amount`,
        code: "amount_invalid",
      });
      return [];
    }
    return [
      { upperBoundGrams: null, upperBoundSatang: null, amountSatang: amount },
    ];
  }

  if (rateType === "free_over") {
    if (rows.length > 1) {
      errors.push({ field: "rates", code: "free_over_one_threshold" });
      return [];
    }
    const threshold = rows.length ? satangOrNull(rows[0].bound) : null;
    const at = rows[0]?.at ?? 0;
    if (threshold === undefined) {
      errors.push({ field: `rate.${at}.bound`, code: "money_invalid" });
      return [];
    }
    // 0 is refused too: the engine reads a zero threshold as "not set"
    // and never offers the method.
    if (!threshold) {
      errors.push({ field: `rate.${at}.bound`, code: "threshold_required" });
      return [];
    }
    return [
      { upperBoundGrams: null, upperBoundSatang: threshold, amountSatang: 0 },
    ];
  }

  // Brackets.
  if (rows.length === 0) {
    errors.push({ field: "rates", code: "rates_required" });
    return [];
  }
  if (rows.length > SHIPPING_LIMITS.maxRates) {
    errors.push({
      field: "rates",
      code: "rates_too_many",
      params: { max: SHIPPING_LIMITS.maxRates },
    });
    return [];
  }
  const byWeight = rateType === "weight_bracket";
  const out: RateDraft[] = [];
  let previous = 0;
  rows.forEach((row, i) => {
    const last = i === rows.length - 1;
    const amount = satangOrNull(row.amount);
    if (amount == null)
      errors.push({ field: `rate.${row.at}.amount`, code: "amount_invalid" });
    const bound = byWeight ? gramsOrNull(row.bound) : satangOrNull(row.bound);
    if (bound === undefined || bound === 0) {
      errors.push({ field: `rate.${row.at}.bound`, code: "bound_invalid" });
    } else if (bound === null && !last) {
      errors.push({ field: `rate.${row.at}.bound`, code: "bound_required" });
    } else if (bound !== null && bound <= previous && i > 0) {
      errors.push({
        field: `rate.${row.at}.bound`,
        code: "bounds_not_ascending",
      });
    }
    if (typeof bound === "number" && bound > previous) previous = bound;
    out.push({
      upperBoundGrams: byWeight ? (bound ?? null) : null,
      upperBoundSatang: byWeight ? null : (bound ?? null),
      amountSatang: amount ?? 0,
    });
  });
  return out;
}

// ─── Setup health ───────────────────────────────────────────

export type ZoneIssue = "no_active_methods" | "only_free_over";

export type ShippingHealth = {
  /** At least one zone has an active method with rates: checkout charges. */
  configured: boolean;
  /** A zone lists "*", so every country gets a quote. */
  hasFallback: boolean;
  zoneIssues: Record<string, ZoneIssue>;
};

/**
 * What the shipping page and the dashboard warn about. When
 * `quoteShipping()` returns no quotes, checkout charges ฿0 shipping
 * (an unconfigured store must still sell), so every gap here is free
 * shipping, not a refused order.
 */
export function shippingHealth(config: ShippingConfig): ShippingHealth {
  const rated = new Set(config.rates.map((r) => r.methodId));
  const zoneIssues: Record<string, ZoneIssue> = {};
  let configured = false;
  let hasFallback = false;
  for (const zone of config.zones) {
    if (zoneCountryCodes(zone).includes(ANY_COUNTRY)) hasFallback = true;
    const live = config.methods.filter(
      (m) => m.zoneId === zone.id && m.active && rated.has(m.id),
    );
    if (live.length === 0) {
      zoneIssues[zone.id] = "no_active_methods";
      continue;
    }
    configured = true;
    // free_over alone offers nothing below the threshold, so those
    // orders get no quote and ship for ฿0.
    if (live.every((m) => m.rateType === "free_over"))
      zoneIssues[zone.id] = "only_free_over";
  }
  return { configured, hasFallback, zoneIssues };
}

// ─── Writes ─────────────────────────────────────────────────

const nowIso = () => new Date().toISOString();

export async function createZone(
  d1: D1Database,
  draft: ZoneDraft,
): Promise<string> {
  const id = nanoid();
  const top = await d1
    .prepare(`SELECT COALESCE(MAX(priority), 0) AS p FROM shop_shipping_zones`)
    .first<{ p: number }>();
  const now = nowIso();
  await d1
    .prepare(
      `INSERT INTO shop_shipping_zones (id, name, priority, country_codes, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
    .bind(
      id,
      draft.name,
      (top?.p ?? 0) + 10,
      JSON.stringify(draft.countryCodes),
      now,
      now,
    )
    .run();
  return id;
}

export async function updateZone(
  d1: D1Database,
  id: string,
  draft: ZoneDraft,
): Promise<void> {
  await d1
    .prepare(
      `UPDATE shop_shipping_zones SET name = ?1, country_codes = ?2, updated_at = ?3 WHERE id = ?4`,
    )
    .bind(draft.name, JSON.stringify(draft.countryCodes), nowIso(), id)
    .run();
}

/** Delete a zone with its methods and rates, in one batch. */
export async function deleteZone(d1: D1Database, id: string): Promise<void> {
  await d1.batch([
    d1
      .prepare(
        `DELETE FROM shop_shipping_rates WHERE method_id IN
           (SELECT id FROM shop_shipping_methods WHERE zone_id = ?1)`,
      )
      .bind(id),
    d1.prepare(`DELETE FROM shop_shipping_methods WHERE zone_id = ?1`).bind(id),
    d1.prepare(`DELETE FROM shop_shipping_zones WHERE id = ?1`).bind(id),
  ]);
}

/**
 * Move one item a step within an ordered list and renumber the whole
 * list, so equal or sparse numbers left by hand-written rows (every
 * zone at the default 100) still move predictably.
 */
export function reorder<T extends { id: string }>(
  items: ReadonlyArray<T>,
  id: string,
  direction: "up" | "down",
): T[] | null {
  const i = items.findIndex((it) => it.id === id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= items.length) return null;
  const next = [...items];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export async function moveZone(
  d1: D1Database,
  zones: ReadonlyArray<ShopShippingZone>,
  id: string,
  direction: "up" | "down",
): Promise<boolean> {
  const sorted = [...zones].sort((a, b) => a.priority - b.priority);
  const next = reorder(sorted, id, direction);
  if (!next) return false;
  const now = nowIso();
  await d1.batch(
    next.map((z, i) =>
      d1
        .prepare(
          `UPDATE shop_shipping_zones SET priority = ?1, updated_at = ?2 WHERE id = ?3`,
        )
        .bind((i + 1) * 10, now, z.id),
    ),
  );
  return true;
}

function rateInserts(d1: D1Database, methodId: string, rates: RateDraft[]) {
  return rates.map((r) =>
    d1
      .prepare(
        `INSERT INTO shop_shipping_rates (id, method_id, upper_bound_grams, upper_bound_satang, amount_satang)
         VALUES (?1, ?2, ?3, ?4, ?5)`,
      )
      .bind(
        nanoid(),
        methodId,
        r.upperBoundGrams,
        r.upperBoundSatang,
        r.amountSatang,
      ),
  );
}

export async function createMethod(
  d1: D1Database,
  zoneId: string,
  draft: MethodDraft,
): Promise<string> {
  const id = nanoid();
  const top = await d1
    .prepare(
      `SELECT COALESCE(MAX(position), 0) AS p FROM shop_shipping_methods WHERE zone_id = ?1`,
    )
    .bind(zoneId)
    .first<{ p: number }>();
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO shop_shipping_methods
           (id, zone_id, name, rate_type, active, position,
            min_weight_grams, max_weight_grams, min_subtotal_satang, max_subtotal_satang)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
      )
      .bind(
        id,
        zoneId,
        draft.name,
        draft.rateType,
        draft.active ? 1 : 0,
        (top?.p ?? 0) + 1,
        draft.minWeightGrams,
        draft.maxWeightGrams,
        draft.minSubtotalSatang,
        draft.maxSubtotalSatang,
      ),
    ...rateInserts(d1, id, draft.rates),
  ]);
  return id;
}

/** Update a method and replace its rate rows in one batch. */
export async function updateMethod(
  d1: D1Database,
  id: string,
  draft: MethodDraft,
): Promise<void> {
  await d1.batch([
    d1
      .prepare(
        `UPDATE shop_shipping_methods SET name = ?1, rate_type = ?2, active = ?3,
           min_weight_grams = ?4, max_weight_grams = ?5,
           min_subtotal_satang = ?6, max_subtotal_satang = ?7
         WHERE id = ?8`,
      )
      .bind(
        draft.name,
        draft.rateType,
        draft.active ? 1 : 0,
        draft.minWeightGrams,
        draft.maxWeightGrams,
        draft.minSubtotalSatang,
        draft.maxSubtotalSatang,
        id,
      ),
    d1.prepare(`DELETE FROM shop_shipping_rates WHERE method_id = ?1`).bind(id),
    ...rateInserts(d1, id, draft.rates),
  ]);
}

export async function deleteMethod(d1: D1Database, id: string): Promise<void> {
  await d1.batch([
    d1.prepare(`DELETE FROM shop_shipping_rates WHERE method_id = ?1`).bind(id),
    d1.prepare(`DELETE FROM shop_shipping_methods WHERE id = ?1`).bind(id),
  ]);
}

export async function setMethodActive(
  d1: D1Database,
  id: string,
  active: boolean,
): Promise<void> {
  await d1
    .prepare(`UPDATE shop_shipping_methods SET active = ?1 WHERE id = ?2`)
    .bind(active ? 1 : 0, id)
    .run();
}

export async function moveMethod(
  d1: D1Database,
  methods: ReadonlyArray<ShopShippingMethod>,
  id: string,
  direction: "up" | "down",
): Promise<boolean> {
  const target = methods.find((m) => m.id === id);
  if (!target) return false;
  const siblings = methods
    .filter((m) => m.zoneId === target.zoneId)
    .sort((a, b) => a.position - b.position);
  const next = reorder(siblings, id, direction);
  if (!next) return false;
  await d1.batch(
    next.map((m, i) =>
      d1
        .prepare(`UPDATE shop_shipping_methods SET position = ?1 WHERE id = ?2`)
        .bind(i + 1, m.id),
    ),
  );
  return true;
}
