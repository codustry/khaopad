import { describe, expect, it } from "vitest";
import { isColumnShown } from "$lib/components/admin/table-priority";
import { PRODUCT_COLUMN_PRIORITY, marginLabel } from "./list-columns";
import { ORDER_COLUMN_PRIORITY } from "../orders/list-columns";

const shown = (map: Record<string, 1 | 2 | 3 | 4 | 5>, width: number) =>
  Object.entries(map)
    .filter(([, p]) => isColumnShown(p, width))
    .map(([k]) => k);

describe("products table columns (#365)", () => {
  it("keeps name, status, price and the row menu at any width", () => {
    expect(shown(PRODUCT_COLUMN_PRIORITY, 400)).toEqual([
      "title",
      "status",
      "price",
      "actions",
    ]);
  });

  it("adds stock and languages from 56rem, margin and type from 64rem", () => {
    expect(shown(PRODUCT_COLUMN_PRIORITY, 900)).toContain("inventory");
    expect(shown(PRODUCT_COLUMN_PRIORITY, 900)).not.toContain("margin");
    // 1440 screen, 256px sidebar, wide page: a 1136px table. Vendor
    // stays under the title so the title keeps room to be read.
    const at1440 = shown(PRODUCT_COLUMN_PRIORITY, 1136);
    expect(at1440).toEqual(expect.arrayContaining(["margin", "type"]));
    expect(at1440).not.toContain("vendor");
    expect(shown(PRODUCT_COLUMN_PRIORITY, 1300)).toEqual(
      Object.keys(PRODUCT_COLUMN_PRIORITY),
    );
  });

  it("formats a margin, a range, or nothing without a cost", () => {
    const pct = (bp: number) => `${bp / 100}%`;
    expect(marginLabel(3200, 3200, pct)).toBe("32%");
    expect(marginLabel(2800, 3500, pct)).toBe("28%–35%");
    expect(marginLabel(null, null, pct)).toBeNull();
    const rounded = (bp: number) => `${Math.round(bp / 100)}%`;
    expect(marginLabel(5340, 5349, rounded)).toBe("53%");
  });
});

describe("orders table columns (#365)", () => {
  it("always shows the order, total and both statuses", () => {
    expect(shown(ORDER_COLUMN_PRIORITY, 400)).toEqual([
      "order",
      "total",
      "payment",
      "fulfillment",
    ]);
  });

  it("shows customer and items from 56rem and channel from 64rem", () => {
    expect(shown(ORDER_COLUMN_PRIORITY, 900)).toEqual(
      expect.arrayContaining(["placed", "customer", "items"]),
    );
    expect(shown(ORDER_COLUMN_PRIORITY, 900)).not.toContain("channel");
    expect(shown(ORDER_COLUMN_PRIORITY, 1024)).toContain("channel");
  });
});
