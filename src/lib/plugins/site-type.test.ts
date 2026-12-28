import { describe, expect, it } from "vitest";
import {
  isFreshSite,
  isSiteType,
  parseSiteType,
  pluginsForSiteType,
  siteTypeFromPlugins,
} from "./site-type";

describe("site type", () => {
  it("is a store exactly when the shop plugin is enabled", () => {
    expect(siteTypeFromPlugins(["shop"])).toBe("store");
    expect(siteTypeFromPlugins(["hello", "shop"])).toBe("store");
    expect(siteTypeFromPlugins(["hello"])).toBe("website");
    expect(siteTypeFromPlugins([])).toBe("website");
    expect(siteTypeFromPlugins(null)).toBe("website");
    expect(siteTypeFromPlugins(undefined)).toBe("website");
  });

  it("parses the setup choice and falls back to website", () => {
    expect(parseSiteType("store")).toBe("store");
    expect(parseSiteType(" store ")).toBe("store");
    expect(parseSiteType("website")).toBe("website");
    expect(parseSiteType("shop")).toBe("website");
    expect(parseSiteType(null)).toBe("website");
    expect(parseSiteType(undefined)).toBe("website");
    expect(isSiteType("store")).toBe(true);
    expect(isSiteType("Store")).toBe(false);
  });

  describe("pluginsForSiteType", () => {
    it("returns null when nothing changes, so nothing is written", () => {
      expect(pluginsForSiteType(undefined, "website")).toBeNull();
      expect(pluginsForSiteType([], "website")).toBeNull();
      expect(pluginsForSiteType(["hello"], "website")).toBeNull();
      expect(pluginsForSiteType(["shop"], "store")).toBeNull();
      expect(pluginsForSiteType(["hello", "shop"], "store")).toBeNull();
    });

    it("adds the shop for a store, keeping other plugins", () => {
      expect(pluginsForSiteType(undefined, "store")).toEqual(["shop"]);
      expect(pluginsForSiteType(["hello"], "store")).toEqual(["hello", "shop"]);
    });

    it("removes only the shop for a website", () => {
      expect(pluginsForSiteType(["shop"], "website")).toEqual([]);
      expect(pluginsForSiteType(["shop", "hello"], "website")).toEqual([
        "hello",
      ]);
    });

    it("tolerates a malformed stored value like the settings load does", () => {
      expect(pluginsForSiteType("shop", "website")).toBeNull();
      expect(pluginsForSiteType({ shop: true }, "store")).toEqual(["shop"]);
      expect(pluginsForSiteType(["gone", "shop"], "store")).toBeNull();
    });
  });
});

describe("isFreshSite (#364)", () => {
  const empty = { articles: 0, pages: 0, products: 0, orders: 0 };

  it("treats a website with no articles and no published pages as fresh", () => {
    expect(
      isFreshSite({ ...empty, products: null, orders: null }, "website"),
    ).toBe(true);
  });

  it("is not fresh once anything is written", () => {
    expect(isFreshSite({ ...empty, articles: 1 }, "website")).toBe(false);
    expect(isFreshSite({ ...empty, pages: 1 }, "website")).toBe(false);
    expect(isFreshSite({ ...empty, articles: 1 }, "store")).toBe(false);
  });

  it("is not fresh for a store with orders or products but no articles", () => {
    expect(isFreshSite({ ...empty, orders: 15 }, "store")).toBe(false);
    expect(isFreshSite({ ...empty, products: 22 }, "store")).toBe(false);
  });

  it("is fresh for an empty store", () => {
    expect(isFreshSite(empty, "store")).toBe(true);
  });

  it("does not hide a store behind the start screen when its counts are unknown", () => {
    expect(
      isFreshSite({ ...empty, products: null, orders: null }, "store"),
    ).toBe(false);
  });

  it("ignores shop counts on a website", () => {
    expect(isFreshSite({ ...empty, orders: 3 }, "website")).toBe(true);
  });
});
