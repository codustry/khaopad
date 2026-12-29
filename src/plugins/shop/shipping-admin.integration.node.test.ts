/**
 * #172: what the shipping admin saves is what checkout quotes. Real
 * SQLite with every migration replayed; the quotes come from the same
 * quoteShipping() that checkout/start and the cart call.
 */
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { loadShippingConfig, quoteShipping } from "./shipping";
import {
  createMethod,
  createZone,
  deleteMethod,
  deleteZone,
  moveMethod,
  moveZone,
  setMethodActive,
  updateMethod,
  validateMethod,
  validateZone,
  type MethodInput,
} from "./shipping-admin";

let sqlite: Database.Database;
let d1: D1Database;

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
});

function zoneDraft(name: string, countries: string, restOfWorld = false) {
  const r = validateZone({ name, countries, restOfWorld }, []);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.value;
}

function methodDraft(input: Partial<MethodInput>) {
  const r = validateMethod({
    name: "Method",
    rateType: "flat",
    active: true,
    minWeight: "",
    maxWeight: "",
    minSubtotal: "",
    maxSubtotal: "",
    rates: [],
    ...input,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.value;
}

const quote = (
  countryCode: string,
  totalWeightGrams: number,
  subtotalSatang: number,
) => quoteShipping(d1, { countryCode, totalWeightGrams, subtotalSatang });

describe("shipping admin round trip through quoteShipping()", () => {
  it("flat + weight bracket + free over, saved by the admin, price a TH cart", async () => {
    const th = await createZone(d1, zoneDraft("Thailand", "TH"));
    const flat = await createMethod(
      d1,
      th,
      methodDraft({ name: "Standard", rates: [{ bound: "", amount: "50" }] }),
    );
    const heavy = await createMethod(
      d1,
      th,
      methodDraft({
        name: "By weight",
        rateType: "weight_bracket",
        rates: [
          { bound: "1000", amount: "40" },
          { bound: "3000", amount: "70" },
          { bound: "", amount: "120" },
        ],
      }),
    );
    const free = await createMethod(
      d1,
      th,
      methodDraft({
        name: "Free over 1,500",
        rateType: "free_over",
        rates: [{ bound: "1500", amount: "" }],
      }),
    );

    // ฿800 cart, 1.2 kg: flat 50, weight tier 2 = 70, free not offered.
    expect(await quote("TH", 1200, 80000)).toEqual([
      { methodId: flat, name: "Standard", amountSatang: 5000, zoneId: th },
      { methodId: heavy, name: "By weight", amountSatang: 7000, zoneId: th },
    ]);
    // ฿1,500 exactly reaches the threshold; 5 kg falls in the open tier.
    expect(
      (await quote("th", 5000, 150000)).map((q) => [
        q.methodId,
        q.amountSatang,
      ]),
    ).toEqual([
      [free, 0],
      [flat, 5000],
      [heavy, 12000],
    ]);
    // Not in any zone: no quotes (checkout then charges ฿0).
    expect(await quote("JP", 1200, 80000)).toEqual([]);
  });

  it("edit replaces the rate rows; type change clears the other column", async () => {
    const th = await createZone(d1, zoneDraft("Thailand", "TH"));
    const id = await createMethod(
      d1,
      th,
      methodDraft({
        rateType: "weight_bracket",
        rates: [
          { bound: "1000", amount: "40" },
          { bound: "", amount: "80" },
        ],
      }),
    );
    await updateMethod(
      d1,
      id,
      methodDraft({
        rateType: "price_bracket",
        rates: [
          { bound: "1000", amount: "60" },
          { bound: "", amount: "0" },
        ],
      }),
    );
    const config = await loadShippingConfig(d1);
    expect(config.rates).toHaveLength(2);
    expect(config.rates.every((r) => r.upperBoundGrams === null)).toBe(true);
    expect((await quote("TH", 99999, 50000))[0].amountSatang).toBe(6000);
    expect((await quote("TH", 99999, 200000))[0].amountSatang).toBe(0);
  });

  it("inactive methods drop out; conditions limit by weight", async () => {
    const th = await createZone(d1, zoneDraft("Thailand", "TH"));
    const small = await createMethod(
      d1,
      th,
      methodDraft({
        name: "Small parcel",
        maxWeight: "2000",
        rates: [{ bound: "", amount: "35" }],
      }),
    );
    expect(await quote("TH", 2500, 10000)).toEqual([]);
    expect(await quote("TH", 1500, 10000)).toHaveLength(1);
    await setMethodActive(d1, small, false);
    expect(await quote("TH", 1500, 10000)).toEqual([]);
  });

  it("zone priority decides the match; moving a zone changes the winner", async () => {
    const th = await createZone(d1, zoneDraft("Thailand", "TH"));
    const row = await createZone(d1, zoneDraft("Rest of world", "", true));
    await createMethod(
      d1,
      th,
      methodDraft({ rates: [{ bound: "", amount: "50" }] }),
    );
    await createMethod(
      d1,
      row,
      methodDraft({ rates: [{ bound: "", amount: "900" }] }),
    );
    expect((await quote("TH", 100, 100))[0].zoneId).toBe(th);
    expect((await quote("US", 100, 100))[0].zoneId).toBe(row);

    const zones = (await loadShippingConfig(d1)).zones;
    expect(await moveZone(d1, zones, row, "up")).toBe(true);
    // "*" now comes first and catches Thailand too.
    expect((await quote("TH", 100, 100))[0].zoneId).toBe(row);
  });

  it("method order is renumbered 1..n", async () => {
    const th = await createZone(d1, zoneDraft("Thailand", "TH"));
    const a = await createMethod(
      d1,
      th,
      methodDraft({ name: "A", rates: [{ bound: "", amount: "1" }] }),
    );
    const b = await createMethod(
      d1,
      th,
      methodDraft({ name: "B", rates: [{ bound: "", amount: "2" }] }),
    );
    const { methods } = await loadShippingConfig(d1);
    await moveMethod(d1, methods, b, "up");
    const after = (await loadShippingConfig(d1)).methods.map((m) => [
      m.id,
      m.position,
    ]);
    expect(after).toEqual([
      [b, 1],
      [a, 2],
    ]);
  });

  it("deleting a method or a zone removes its rows", async () => {
    const th = await createZone(d1, zoneDraft("Thailand", "TH"));
    const a = await createMethod(
      d1,
      th,
      methodDraft({ rates: [{ bound: "", amount: "1" }] }),
    );
    await createMethod(
      d1,
      th,
      methodDraft({ rates: [{ bound: "", amount: "2" }] }),
    );
    await deleteMethod(d1, a);
    expect((await loadShippingConfig(d1)).rates).toHaveLength(1);
    await deleteZone(d1, th);
    expect(await loadShippingConfig(d1)).toEqual({
      zones: [],
      methods: [],
      rates: [],
    });
  });

  it("existing hand-written rows (default priority 100, no positions) still quote and move", async () => {
    sqlite.exec(`
      INSERT INTO shop_shipping_zones (id, name, priority, country_codes, created_at, updated_at)
        VALUES ('zone_th', 'Thailand', 100, '["TH"]', 'x', 'x'), ('zone_w', 'World', 100, '["*"]', 'x', 'x');
      INSERT INTO shop_shipping_methods (id, zone_id, name, rate_type) VALUES ('m1', 'zone_th', 'Std', 'flat');
      INSERT INTO shop_shipping_rates (id, method_id, amount_satang) VALUES ('r1', 'm1', 4000);
    `);
    expect((await quote("TH", 0, 0))[0]?.amountSatang).toBe(4000);
    const zones = (await loadShippingConfig(d1)).zones;
    expect(await moveZone(d1, zones, "zone_w", "up")).toBe(true);
    const after = (await loadShippingConfig(d1)).zones.map((z) => [
      z.id,
      z.priority,
    ]);
    expect(after).toEqual([
      ["zone_w", 10],
      ["zone_th", 20],
    ]);
  });
});
