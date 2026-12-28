import { describe, expect, it } from "vitest";
import type { NavGroup, NavItem } from "./sidebar-nav";
import { listSections, normalizePath, sectionFor } from "./section-tabs";

const icon = (() => null) as unknown as NavItem["icon"];
const item = (
  href: string,
  roles?: NavItem["roles"],
  extra: Partial<NavItem> = {},
): NavItem => ({
  href: href as NavItem["href"],
  label: () => href,
  icon,
  roles,
  ...extra,
});
const ADMINS = ["super_admin", "admin"] as const;
const labels = { settings: () => "Settings", settingsGeneral: () => "General" };

const groups: NavGroup[] = [
  {
    id: "main",
    title: () => "Home",
    items: [item("/admin/dashboard")],
  },
  {
    id: "shop",
    title: () => "Shop",
    items: [
      item("/admin/shop/orders", ADMINS),
      item("/admin/shop/products", [...ADMINS, "editor"]),
      item("/admin/shop/discounts", ADMINS),
      item("/admin/shop/payments/slips", ADMINS),
      item("/admin/shop/hidden", ADMINS, { inSidebar: false }),
    ],
  },
  {
    id: "admin",
    title: () => "Administration",
    items: [
      item("/admin/users", ADMINS),
      item("/admin/settings/updates", ["super_admin"]),
      item("/admin/settings/search", ADMINS),
      item("/admin/settings/seo", ADMINS),
      item("/admin/settings", ADMINS),
    ],
  },
];

describe("listSections", () => {
  it("builds Shop from the shop group and Settings from /admin/settings/*", () => {
    const sections = listSections(groups, "super_admin", labels);
    expect(sections.map((s) => s.id)).toEqual(["shop", "settings"]);
    expect(sections[0].tabs.map((t) => t.href)).toEqual([
      "/admin/shop/orders",
      "/admin/shop/products",
      "/admin/shop/discounts",
      "/admin/shop/payments/slips",
    ]);
    // General first, then the preferred order, not registry order.
    expect(sections[1].tabs.map((t) => t.href)).toEqual([
      "/admin/settings",
      "/admin/settings/seo",
      "/admin/settings/search",
      "/admin/settings/updates",
    ]);
    expect(sections[1].tabs[0].label()).toBe("General");
  });

  it("applies role gating like the sidebar", () => {
    const admin = listSections(groups, "admin", labels);
    expect(admin[1].tabs.map((t) => t.href)).not.toContain(
      "/admin/settings/updates",
    );
    const editor = listSections(groups, "editor", labels);
    expect(editor.map((s) => s.id)).toEqual(["shop"]);
    expect(editor[0].tabs.map((t) => t.href)).toEqual(["/admin/shop/products"]);
    expect(listSections(groups, null, labels)).toEqual([
      { id: "shop", label: expect.any(Function), tabs: [], phoneOnly: true },
    ]);
  });

  it("has no Shop section when the shop group is gated away", () => {
    const noShop = groups.filter((g) => g.id !== "shop");
    expect(listSections(noShop, "admin", labels).map((s) => s.id)).toEqual([
      "settings",
    ]);
  });
});

describe("sectionFor", () => {
  const sections = listSections(groups, "super_admin", labels);

  it("matches only a page that is itself a tab", () => {
    expect(sectionFor(sections, "/admin/shop/orders")?.current.href).toBe(
      "/admin/shop/orders",
    );
    expect(sectionFor(sections, "/admin/shop/orders/")?.section.id).toBe(
      "shop",
    );
    expect(sectionFor(sections, "/admin/settings")?.section.id).toBe(
      "settings",
    );
    // Detail screens keep their back link instead.
    expect(sectionFor(sections, "/admin/shop/orders/ord_1")).toBeNull();
    expect(sectionFor(sections, "/admin/dashboard")).toBeNull();
    expect(sectionFor(sections, "/admin/users")).toBeNull();
  });

  it("tells Payments apart from its Slips sub-page", () => {
    expect(
      sectionFor(sections, "/admin/shop/payments/slips")?.current.href,
    ).toBe("/admin/shop/payments/slips");
  });

  it("shows no row of one tab", () => {
    const editor = listSections(groups, "editor", labels);
    expect(sectionFor(editor, "/admin/shop/products")).toBeNull();
  });
});

describe("normalizePath", () => {
  it("strips trailing slashes but keeps the root", () => {
    expect(normalizePath("/admin/settings/")).toBe("/admin/settings");
    expect(normalizePath("/")).toBe("/");
  });
});
