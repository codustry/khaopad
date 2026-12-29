import { describe, expect, it } from "vitest";
import { isColumnShown } from "$lib/components/admin/table-priority";
import {
  DISCOUNT_COLUMN_PRIORITY as P,
  combinesWithClasses,
  hasEnded,
} from "./list-columns";

describe("discounts list columns (#366)", () => {
  it("keeps name, value, status and the menu on every table width", () => {
    for (const k of ["code", "value", "status", "actions"] as const) {
      expect(isColumnShown(P[k], 320)).toBe(true);
    }
  });

  it("adds used, then type and end date, then combinations as the table widens", () => {
    // 1024 viewport → 720px table; 1280 → 976px; 1440 → 1136px.
    expect(isColumnShown(P.used, 720)).toBe(true);
    expect(isColumnShown(P.ends, 720)).toBe(false);
    expect(isColumnShown(P.ends, 976)).toBe(true);
    expect(isColumnShown(P.kind, 976)).toBe(true);
    expect(isColumnShown(P.combines, 976)).toBe(false);
    expect(isColumnShown(P.combines, 1136)).toBe(true);
  });

  it("reads the stacking rule; null or broken JSON combines with nothing", () => {
    expect(combinesWithClasses(null)).toEqual([]);
    expect(combinesWithClasses("{oops")).toEqual([]);
    expect(
      combinesWithClasses('{"product":false,"order":false,"shipping":false}'),
    ).toEqual([]);
    expect(
      combinesWithClasses('{"product":true,"order":false,"shipping":true}'),
    ).toEqual(["product", "shipping"]);
  });

  it("knows when a discount has ended", () => {
    const now = new Date("2026-06-01T00:00:00.000Z");
    expect(hasEnded(null, now)).toBe(false);
    expect(hasEnded("2026-05-31T23:59:00.000Z", now)).toBe(true);
    expect(hasEnded("2026-06-02T00:00:00.000Z", now)).toBe(false);
  });
});
