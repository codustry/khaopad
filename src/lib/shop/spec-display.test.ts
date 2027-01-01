import { describe, expect, it } from "vitest";
import { specRowText, storefrontSpecRows } from "./spec-display";

const words = { yes: "Yes", no: "No" };
const base = {
  attributeKey: "k",
  label: "K",
  qualifier: null,
  dataType: "number",
  displayValue: 5 as string | number | boolean | string[] | null,
  standardValue: 5 as number | null,
  standardValueMax: 5 as number | null,
  unit: null as string | null,
};

describe("specRowText", () => {
  it("prints scalars, units, booleans and lists", () => {
    expect(specRowText(base, words)).toBe("5");
    expect(
      specRowText(
        {
          ...base,
          dataType: "measurement",
          displayValue: 0.5,
          standardValue: 50,
          standardValueMax: 50,
          unit: "mbar",
        },
        words,
      ),
    ).toBe("0.5 mbar");
    expect(
      specRowText({ ...base, dataType: "boolean", displayValue: false }, words),
    ).toBe("No");
    expect(
      specRowText(
        { ...base, dataType: "multiselect", displayValue: ["a", "b"] },
        words,
      ),
    ).toBe("a, b");
  });

  it("prints a range in the authored unit", () => {
    expect(
      specRowText(
        {
          ...base,
          dataType: "measurement",
          displayValue: 22,
          standardValue: 22000,
          standardValueMax: 25000,
          unit: "kg",
        },
        words,
      ),
    ).toBe("22–25 kg");
  });

  it("labels a qualified row with its qualifier", () => {
    expect(
      storefrontSpecRows([{ rows: [{ ...base, qualifier: "50hz" }] }], words),
    ).toEqual([{ id: "k|50hz", label: "K (50hz)", value: "5" }]);
  });
});
