/**
 * #386: the `keyvalue` registry field — an ordered list of {key, value}
 * rows for a plain spec table.
 */
import { describe, expect, it } from "vitest";
import { validateFieldValue, KEYVALUE_MAX_ROWS } from "./validate";
import { FIELD_TYPES } from "./schema";
import { PROMOTABLE_FIELD_TYPES, indexColumnFor } from "./types";
import {
  FIELD_EDITORS,
  fieldName,
} from "$lib/components/admin/registry/field-map";

const field = (required = false) => ({
  apiId: "specs",
  type: "keyvalue" as const,
  required,
  configJson: null,
});

describe("keyvalue field", () => {
  it("is a registered, non-promotable, document field", () => {
    expect(FIELD_TYPES).toContain("keyvalue");
    expect(PROMOTABLE_FIELD_TYPES.has("keyvalue")).toBe(false);
    expect(indexColumnFor("keyvalue")).toBeNull();
    expect(FIELD_EDITORS.keyvalue.editor).toBe("keyvalue");
    expect(fieldName("keyvalue", "specs", "th")).toBe("l.th.specs");
  });

  it("keeps order, trims, and drops blank rows", () => {
    expect(
      validateFieldValue(field(), [
        { key: " Weight ", value: " 20 kg " },
        { key: "", value: "" },
        { key: "Colour", value: "" },
        { key: "Power", value: 230 },
      ]),
    ).toEqual([
      { key: "Weight", value: "20 kg" },
      { key: "Colour", value: "" },
      { key: "Power", value: "230" },
    ]);
  });

  it("treats an empty table as no value, so required applies", () => {
    expect(validateFieldValue(field(), [{ key: "", value: " " }])).toBe(
      undefined,
    );
    expect(() => validateFieldValue(field(true), [])).toThrow(/required/);
    expect(() =>
      validateFieldValue(field(true), [{ key: "", value: "" }]),
    ).toThrow(/required/);
  });

  it("refuses bad shapes", () => {
    expect(() => validateFieldValue(field(), "Weight: 20")).toThrow(
      /list of \{key, value\} rows/,
    );
    expect(() => validateFieldValue(field(), [["Weight", "20"]])).toThrow(
      /list of \{key, value\} rows/,
    );
    expect(() =>
      validateFieldValue(field(), [{ key: "", value: "orphan" }]),
    ).toThrow(/value without a key/);
    expect(() =>
      validateFieldValue(field(), [{ key: { a: 1 }, value: "x" }]),
    ).toThrow(/text/);
    expect(() =>
      validateFieldValue(field(), [{ key: "k".repeat(201), value: "x" }]),
    ).toThrow(/longer than/);
    const many = Array.from({ length: KEYVALUE_MAX_ROWS + 1 }, (_, i) => ({
      key: `k${i}`,
      value: "v",
    }));
    expect(() => validateFieldValue(field(), many)).toThrow(/at most/);
  });
});
