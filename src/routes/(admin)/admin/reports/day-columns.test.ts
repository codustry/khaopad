import { describe, expect, it } from "vitest";
import { isColumnShown } from "$lib/components/admin/table-priority";
import { DAY_COLUMN_PRIORITY } from "./day-columns";

const shown = (width: number) =>
  Object.entries(DAY_COLUMN_PRIORITY)
    .filter(([, p]) => isColumnShown(p, width))
    .map(([k]) => k);

describe("reports daily table priorities", () => {
  it("keeps only date, orders and net on a phone", () => {
    expect(shown(343)).toEqual(["date", "orders", "net"]);
  });
  it("adds gross and VAT on a tablet, everything on desktop", () => {
    expect(shown(700)).toEqual(["date", "orders", "gross", "net", "vat"]);
    expect(shown(1200)).toHaveLength(7);
  });
});
