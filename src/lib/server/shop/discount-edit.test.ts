import { describe, expect, it } from "vitest";
import { parseSimpleCodeEdit } from "./discount-edit";
import {
  isoToWallClock,
  promotionTitle,
  promotionValue,
  wallClockToIso,
} from "./promotion-form";

function fd(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

describe("parseSimpleCodeEdit", () => {
  it("maps a percent code with an end date in Bangkok time", () => {
    const r = parseSimpleCodeEdit(
      fd({
        value_percent: "10",
        ends_at: "2027-01-31T23:59",
        max_redemptions: "100",
        max_per_customer: "",
        min_order_baht: "500",
        description: " New year ",
      }),
      "percent",
    );
    expect(r).toEqual({
      ok: true,
      patch: {
        valuePercent: 10,
        startsAt: null,
        endsAt: "2027-01-31T16:59:00.000Z",
        maxRedemptions: 100,
        maxPerCustomer: null,
        minOrderSatang: 50000,
        description: "New year",
      },
    });
  });

  it("maps a fixed code and clears blank limits", () => {
    const r = parseSimpleCodeEdit(fd({ value_baht: "150.50" }), "fixed_satang");
    expect(r.ok && r.patch.valueSatang).toBe(15050);
    expect(r.ok && r.patch.maxRedemptions).toBeNull();
  });

  it("leaves the value alone for free shipping", () => {
    const r = parseSimpleCodeEdit(fd({}), "free_shipping");
    expect(r.ok && "valuePercent" in r.patch).toBe(false);
    expect(r.ok && "valueSatang" in r.patch).toBe(false);
  });

  it("names the first problem", () => {
    const err = (f: Record<string, string>, kind = "percent" as const) => {
      const r = parseSimpleCodeEdit(fd(f), kind);
      return r.ok ? null : r.error;
    };
    expect(err({ value_percent: "0" })).toBe("value_percent");
    expect(err({ value_percent: "150" })).toBe("value_percent");
    expect(
      parseSimpleCodeEdit(fd({ value_baht: "-1" }), "fixed_satang"),
    ).toEqual({
      ok: false,
      error: "value_baht",
    });
    expect(err({ value_percent: "5", ends_at: "tomorrow" })).toBe("date");
    expect(
      err({
        value_percent: "5",
        starts_at: "2027-02-01T00:00",
        ends_at: "2027-01-01T00:00",
      }),
    ).toBe("date_order");
    expect(err({ value_percent: "5", max_redemptions: "1.5" })).toBe("limit");
    expect(err({ value_percent: "5", min_order_baht: "abc" })).toBe(
      "min_order",
    );
  });
});

describe("promotion helpers", () => {
  it("round-trips Bangkok wall-clock time", () => {
    expect(wallClockToIso("2027-01-01T00:00")).toBe("2026-12-31T17:00:00.000Z");
    expect(wallClockToIso("nope")).toBeNull();
    expect(isoToWallClock("2026-12-31T17:00:00.000Z")).toBe("2027-01-01T00:00");
    expect(isoToWallClock(null)).toBe("");
  });

  it("picks the promotion title in the admin's locale", () => {
    const json = JSON.stringify({ en: "Year-end 10% off", th: "ลดส่งท้ายปี 10%" });
    expect(promotionTitle("Year-end 10% off", json, "th")).toBe("ลดส่งท้ายปี 10%");
    expect(promotionTitle("Year-end 10% off", json, "en")).toBe(
      "Year-end 10% off",
    );
    expect(promotionTitle("Only", null, "th")).toBe("Only");
    expect(promotionTitle("Only", "{bad", "th")).toBe("Only");
  });

  it("summarises a v2 value", () => {
    expect(promotionValue('{"kind":"percent","percent":15}')).toEqual({
      percent: 15,
      satang: null,
    });
    expect(promotionValue('{"kind":"fixed","fixed_satang":10000}')).toEqual({
      percent: null,
      satang: 10000,
    });
    expect(promotionValue(null)).toBeNull();
    expect(promotionValue('{"tiers":[]}')).toBeNull();
    expect(promotionValue('{"kind":"percent","percent":0}')).toBeNull();
  });
});
