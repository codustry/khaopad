import { describe, expect, it, vi } from "vitest";
import { listNavGroups, type NavGroup, type NavItem } from "./sidebar-nav";
import {
  buildSidebarTree,
  locateInTree,
  type SidebarNode,
} from "./sidebar-tree";

// Same stubs as sidebar-nav.node.test.ts: icons are irrelevant here, and
// vitest cannot evaluate the registrations → plugin cycle, so the
// bundled plugins are imported explicitly below, after core.
vi.mock("@lucide/svelte", () => {
  const Icon = (): null => null;
  return new Proxy(
    {},
    {
      get: (_t, key) => (key === "then" ? undefined : Icon),
      has: () => true,
    },
  );
});
vi.mock("$lib/plugins/registrations", () => ({ _pluginModules: [] }));

/** The tree as plain hrefs: "entry" or "entry > child, child". */
function shape(nodes: ReadonlyArray<SidebarNode>): string[] {
  return nodes.map((n) => {
    const head = n.link ? n.href : n.id;
    return n.children.length
      ? `${head} > ${n.children.map((c) => c.href).join(", ")}`
      : head;
  });
}

describe("buildSidebarTree on the real registry", async () => {
  await import("$plugins/hello");
  await import("$plugins/shop");
  await import("$plugins/reviews");
  const store = listNavGroups(["shop"]);
  const website = listNavGroups([]);
  const all = (groups: ReadonlyArray<NavGroup>) =>
    groups.flatMap((g) => g.items);

  it("gives an online store a short Shopify-style list", () => {
    expect(shape(buildSidebarTree(store, "store", "super_admin"))).toEqual([
      "/admin/dashboard",
      "/admin/shop/orders > /admin/shop/payments/slips",
      "/admin/shop/products > /admin/shop/collections, /admin/reviews",
      "/admin/shop/customers",
      "/admin/shop/discounts",
      "group:content > /admin/articles, /admin/pages, /admin/media, /admin/categories, /admin/comments, /admin/forms, /admin/subscribers, /admin/navigation, /admin/blocks, /admin/redirects",
      "/admin/reports > /admin/reports/marketing, /admin/analytics",
    ]);
  });

  it("gives a website its content as main entries and no shop at all", () => {
    const tree = buildSidebarTree(website, "website", "super_admin");
    expect(shape(tree)).toEqual([
      "/admin/dashboard",
      "/admin/articles > /admin/categories, /admin/comments",
      "/admin/pages > /admin/navigation, /admin/blocks, /admin/redirects",
      "/admin/media",
      "/admin/forms",
      "/admin/subscribers",
      "/admin/analytics",
    ]);
    expect(JSON.stringify(shape(tree))).not.toContain("/admin/shop");
  });

  it("keeps the main list short (the point of the change)", () => {
    // #366 added Customers (Shopify's order: orders, products, customers).
    expect(buildSidebarTree(store, "store", "super_admin")).toHaveLength(7);
    expect(buildSidebarTree(website, "website", "super_admin")).toHaveLength(7);
  });

  it("leaves Settings, Profile and the Settings hub out of the tree", () => {
    const hrefs = buildSidebarTree(store, "store", "super_admin").flatMap(
      (n) => [n.href, ...n.children.map((c) => c.href)],
    );
    for (const href of [
      "/admin/settings",
      "/admin/profile",
      "/admin/users",
      "/admin/shop/payments",
      "/admin/tags",
    ]) {
      expect(hrefs).not.toContain(href);
    }
  });

  it("moves Payments into the Settings hub, only while the shop is on", () => {
    const hub = (groups: ReadonlyArray<NavGroup>) =>
      groups.find((g) => g.id === "admin")!.items.map((i) => i.href);
    expect(hub(store)).toContain("/admin/shop/payments");
    expect(hub(website)).not.toContain("/admin/shop/payments");
  });

  it("promotes sub-items when the viewer cannot see their entry", () => {
    // Editors see neither Orders nor Reports, but do see Visitor sources.
    expect(shape(buildSidebarTree(store, "store", "editor"))).toEqual([
      "/admin/dashboard",
      "/admin/shop/products > /admin/shop/collections, /admin/reviews",
      "group:content > /admin/articles, /admin/pages, /admin/media, /admin/categories, /admin/comments, /admin/forms, /admin/navigation, /admin/blocks, /admin/redirects",
      "/admin/analytics",
    ]);
    // Authors: no Pages, so nothing under it either.
    expect(shape(buildSidebarTree(website, "website", "author"))).toEqual([
      "/admin/dashboard",
      "/admin/articles > /admin/categories",
      "/admin/media",
    ]);
  });

  it("adds a plugin group (hello) as a main entry after the layout", () => {
    const tree = buildSidebarTree(
      listNavGroups(["shop", "hello"]),
      "store",
      "super_admin",
    );
    expect(tree.at(-1)?.href).toBe("/admin/hello");
  });

  it("locates the page: entry, sub-item, or nothing", () => {
    const tree = buildSidebarTree(store, "store", "super_admin");
    const items = all(store);
    const at = (path: string) => {
      const spot = locateInTree(tree, path, items);
      return spot ? [spot.node.id, spot.child?.href ?? null] : null;
    };
    expect(at("/admin/shop/orders")).toEqual(["/admin/shop/orders", null]);
    expect(at("/admin/shop/orders/ord_1")).toEqual([
      "/admin/shop/orders",
      null,
    ]);
    expect(at("/admin/shop/payments/slips")).toEqual([
      "/admin/shop/orders",
      "/admin/shop/payments/slips",
    ]);
    expect(at("/admin/tags")).toEqual(["group:content", "/admin/categories"]);
    expect(at("/admin/reports/marketing")).toEqual([
      "/admin/reports",
      "/admin/reports/marketing",
    ]);
    expect(at("/admin/reports")).toEqual(["/admin/reports", null]);
    // Payments belongs to the Settings hub now; not a sidebar page.
    expect(at("/admin/shop/payments")).toBeNull();
    expect(at("/admin/settings")).toBeNull();
  });

  it("keeps a promoted entry's aliases (Categories lights on Tags)", () => {
    const tree = buildSidebarTree(website, "website", "author");
    const spot = locateInTree(tree, "/admin/tags", all(website));
    expect(spot?.child?.href).toBe("/admin/categories");
  });
});

describe("buildSidebarTree with a plugin item that names its parent", () => {
  const icon = (() => null) as unknown as NavItem["icon"];
  const item = (href: string, extra: Partial<NavItem> = {}): NavItem => ({
    href: href as NavItem["href"],
    label: () => href,
    icon,
    ...extra,
  });
  const groups: NavGroup[] = [
    {
      id: "main",
      title: () => "Home",
      items: [item("/admin/dashboard"), item("/admin/articles")],
    },
    {
      id: "extra",
      title: () => "Extra",
      items: [
        item("/admin/x-notes" as string, {
          parent: "/admin/articles" as NavItem["href"],
        }),
        item("/admin/x-orphan" as string, {
          parent: "/admin/nowhere" as NavItem["href"],
        }),
      ],
    },
  ];

  it("puts it under that entry, or on its own when the entry is absent", () => {
    expect(shape(buildSidebarTree(groups, "website", "admin"))).toEqual([
      "/admin/dashboard",
      "/admin/articles > /admin/x-notes",
      "/admin/x-orphan",
    ]);
  });
});
