import { describe, expect, it } from "vitest";
import {
  parseCountryCodes,
  reorder,
  shippingHealth,
  validateMethod,
  validateZone,
  type MethodInput,
} from "./shipping-admin";
import type { ShippingConfig } from "./shipping";

const method = (over: Partial<MethodInput> = {}): MethodInput => ({
  name: "Standard",
  rateType: "flat",
  active: true,
  minWeight: "",
  maxWeight: "",
  minSubtotal: "",
  maxSubtotal: "",
  rates: [{ bound: "", amount: "50" }],
  ...over,
});

const codes = (r: ReturnType<typeof validateMethod>) =>
  r.ok ? [] : r.errors.map((e) => `${e.field}:${e.code}`);

describe("validateZone", () => {
  it("normalises codes and accepts a Thai zone", () => {
    const r = validateZone(
      { name: " Thailand ", countries: "th", restOfWorld: false },
      [],
    );
    expect(r).toEqual({
      ok: true,
      value: { name: "Thailand", countryCodes: ["TH"] },
    });
  });

  it("splits on commas, spaces and new lines without duplicates", () => {
    expect(parseCountryCodes("th, la\nKH  th;mm")).toEqual([
      "TH",
      "LA",
      "KH",
      "MM",
    ]);
  });

  it("rejects unknown codes and names them", () => {
    const r = validateZone(
      { name: "Asia", countries: "TH, XX, Thailand", restOfWorld: false },
      [],
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors[0]).toMatchObject({
        field: "countries",
        code: "country_unknown",
        params: { codes: "XX, THAILAND" },
      });
    }
  });

  it("requires a name and at least one country", () => {
    const r = validateZone({ name: "", countries: "", restOfWorld: false }, []);
    expect(r.ok ? [] : r.errors.map((e) => e.code)).toEqual([
      "name_required",
      "countries_required",
    ]);
  });

  it("rest of world stores the * marker", () => {
    const r = validateZone(
      { name: "Rest of world", countries: "", restOfWorld: true },
      [],
    );
    expect(r.ok && r.value.countryCodes).toEqual(["*"]);
  });

  it("refuses a country another zone already lists (the engine would never use it)", () => {
    const others = [{ id: "z1", name: "Thailand", countryCodes: '["TH"]' }];
    const r = validateZone(
      { name: "SEA", countries: "LA, TH", restOfWorld: false },
      others,
    );
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.errors[0].params).toEqual({ code: "TH", zone: "Thailand" });
  });

  it("refuses a second rest-of-world zone", () => {
    const others = [{ id: "z1", name: "World", countryCodes: '["*"]' }];
    const r = validateZone(
      { name: "Other", countries: "", restOfWorld: true },
      others,
    );
    expect(r.ok ? null : r.errors[0].code).toBe("country_taken");
  });
});

describe("validateMethod", () => {
  it("flat: one amount, baht to satang", () => {
    const r = validateMethod(
      method({ rates: [{ bound: "", amount: "45.50" }] }),
    );
    expect(r.ok && r.value.rates).toEqual([
      { upperBoundGrams: null, upperBoundSatang: null, amountSatang: 4550 },
    ]);
  });

  it("flat: more than one row is an error, empty rows are ignored", () => {
    expect(
      codes(
        validateMethod(
          method({
            rates: [
              { bound: "", amount: "50" },
              { bound: "", amount: "" },
              { bound: "", amount: "60" },
            ],
          }),
        ),
      ),
    ).toEqual(["rates:flat_one_row"]);
  });

  it("free_over: exactly one threshold, stored in the satang column with amount 0", () => {
    const r = validateMethod(
      method({
        rateType: "free_over",
        rates: [{ bound: "1,500", amount: "" }],
      }),
    );
    expect(r.ok && r.value.rates).toEqual([
      { upperBoundGrams: null, upperBoundSatang: 150000, amountSatang: 0 },
    ]);
    expect(
      codes(
        validateMethod(
          method({
            rateType: "free_over",
            rates: [
              { bound: "1000", amount: "" },
              { bound: "2000", amount: "" },
            ],
          }),
        ),
      ),
    ).toEqual(["rates:free_over_one_threshold"]);
  });

  it("free_over: a missing or zero threshold is refused (zero would never be offered)", () => {
    expect(
      codes(validateMethod(method({ rateType: "free_over", rates: [] }))),
    ).toEqual(["rate.0.bound:threshold_required"]);
    expect(
      codes(
        validateMethod(
          method({
            rateType: "free_over",
            rates: [{ bound: "0", amount: "" }],
          }),
        ),
      ),
    ).toEqual(["rate.0.bound:threshold_required"]);
  });

  it("weight brackets: ascending grams, last row open", () => {
    const r = validateMethod(
      method({
        rateType: "weight_bracket",
        rates: [
          { bound: "1000", amount: "40" },
          { bound: "3000", amount: "60" },
          { bound: "", amount: "90" },
        ],
      }),
    );
    expect(r.ok && r.value.rates).toEqual([
      { upperBoundGrams: 1000, upperBoundSatang: null, amountSatang: 4000 },
      { upperBoundGrams: 3000, upperBoundSatang: null, amountSatang: 6000 },
      { upperBoundGrams: null, upperBoundSatang: null, amountSatang: 9000 },
    ]);
  });

  it("brackets: overlap (not ascending), a gap (open row in the middle) and bad bounds", () => {
    const r = validateMethod(
      method({
        rateType: "price_bracket",
        rates: [
          { bound: "500", amount: "50" },
          { bound: "500", amount: "40" },
          { bound: "", amount: "30" },
          { bound: "abc", amount: "x" },
        ],
      }),
    );
    expect(codes(r)).toEqual([
      "rate.1.bound:bounds_not_ascending",
      "rate.2.bound:bound_required",
      "rate.3.amount:amount_invalid",
      "rate.3.bound:bound_invalid",
    ]);
  });

  it("price brackets store satang bounds, not grams", () => {
    const r = validateMethod(
      method({
        rateType: "price_bracket",
        rates: [
          { bound: "999.99", amount: "50" },
          { bound: "", amount: "0" },
        ],
      }),
    );
    expect(r.ok && r.value.rates[0]).toEqual({
      upperBoundGrams: null,
      upperBoundSatang: 99999,
      amountSatang: 5000,
    });
  });

  it("conditions: numbers checked and min <= max", () => {
    const r = validateMethod(
      method({
        minWeight: "2000",
        maxWeight: "1000",
        minSubtotal: "-1",
        maxSubtotal: "",
      }),
    );
    expect(codes(r)).toEqual([
      "minSubtotal:money_invalid",
      "maxWeight:min_over_max",
    ]);
  });

  it("unknown rate type", () => {
    expect(codes(validateMethod(method({ rateType: "carrier" })))).toEqual([
      "rateType:rate_type_invalid",
    ]);
  });
});

describe("shippingHealth", () => {
  const zone = (id: string, codes: string[]) => ({
    id,
    name: id,
    priority: 10,
    countryCodes: JSON.stringify(codes),
    createdAt: "",
    updatedAt: "",
  });
  const m = (id: string, zoneId: string, rateType: string, active = true) => ({
    id,
    zoneId,
    name: id,
    rateType: rateType as "flat",
    active,
    position: 1,
    minWeightGrams: null,
    maxWeightGrams: null,
    minSubtotalSatang: null,
    maxSubtotalSatang: null,
  });
  const r = (methodId: string) => ({
    id: `r-${methodId}`,
    methodId,
    upperBoundGrams: null,
    upperBoundSatang: null,
    amountSatang: 100,
  });

  it("empty config is not configured", () => {
    expect(shippingHealth({ zones: [], methods: [], rates: [] })).toEqual({
      configured: false,
      hasFallback: false,
      zoneIssues: {},
    });
  });

  it("flags zones with no live method and zones with only free_over", () => {
    const config: ShippingConfig = {
      zones: [zone("th", ["TH"]), zone("sea", ["LA"]), zone("row", ["*"])],
      methods: [
        m("flat", "th", "flat"),
        m("free", "sea", "free_over"),
        m("off", "row", "flat", false),
      ],
      rates: [r("flat"), r("free"), r("off")],
    };
    expect(shippingHealth(config)).toEqual({
      configured: true,
      hasFallback: true,
      zoneIssues: { sea: "only_free_over", row: "no_active_methods" },
    });
  });

  it("a method without rate rows does not count", () => {
    const config: ShippingConfig = {
      zones: [zone("th", ["TH"])],
      methods: [m("flat", "th", "flat")],
      rates: [],
    };
    expect(shippingHealth(config).configured).toBe(false);
  });
});

describe("reorder", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("moves one step and refuses the ends", () => {
    expect(reorder(items, "b", "up")?.map((i) => i.id)).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(reorder(items, "b", "down")?.map((i) => i.id)).toEqual([
      "a",
      "c",
      "b",
    ]);
    expect(reorder(items, "a", "up")).toBeNull();
    expect(reorder(items, "c", "down")).toBeNull();
    expect(reorder(items, "zz", "up")).toBeNull();
  });
});
