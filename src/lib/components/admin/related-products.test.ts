import { describe, expect, it } from "vitest";
import {
  applyPickedProducts,
  parseRefs,
  refsFormValues,
  refsSnapshot,
  setRefKind,
  type ProductRef,
} from "./related-products";

const linked: ProductRef[] = [
  { productId: "a", refKind: "mentioned" },
  { productId: "b", refKind: "promoted" },
];

describe("related products helpers", () => {
  it("keeps picked products, appends new ones as featured, drops unpicked", () => {
    expect(applyPickedProducts(linked, ["b", "c"])).toEqual([
      { productId: "b", refKind: "promoted" },
      { productId: "c", refKind: "featured" },
    ]);
    expect(applyPickedProducts(linked, [])).toEqual([]);
  });

  it("changes one kind", () => {
    expect(setRefKind(linked, "a", "featured")[0]).toEqual({
      productId: "a",
      refKind: "featured",
    });
    expect(setRefKind(linked, "zzz", "featured")).toEqual(linked);
  });

  it("serialises for the form and for dirty tracking", () => {
    expect(refsFormValues(linked)).toEqual(["a:mentioned", "b:promoted"]);
    expect(refsSnapshot([...linked].reverse())).toBe(refsSnapshot(linked));
  });

  it("parses posted values, skipping bad kinds and de-duplicating", () => {
    expect(
      parseRefs([
        "a:featured",
        "b:bogus",
        ":featured",
        "a:promoted",
        "c:mentioned",
      ]),
    ).toEqual([
      { productId: "a", refKind: "promoted" },
      { productId: "c", refKind: "mentioned" },
    ]);
  });
});
