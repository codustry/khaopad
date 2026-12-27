import { describe, expect, it } from "vitest";
import {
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
