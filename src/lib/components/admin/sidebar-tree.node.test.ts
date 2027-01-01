import { describe, expect, it, vi } from "vitest";
import { listNavGroups, type NavGroup, type NavItem } from "./sidebar-nav";
import { listSections } from "./section-tabs";
import {
  buildDrawerTree,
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

/** Every href in the tree, entries and sub-items. */
function treeHrefs(nodes: ReadonlyArray<SidebarNode>): string[] {
  return nodes.flatMap((n) => [n.href, ...n.children.map((c) => c.href)]);
}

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
      "/admin/shop/products > /admin/shop/inventory, /admin/shop/purchase-orders, /admin/shop/collections, /admin/reviews",
      "/admin/shop/customers",
      "/admin/shop/discounts",
      "group:content > /admin/articles, /admin/pages, /admin/media, /admin/categories, /admin/comments, /admin/forms, /admin/subscribers, /admin/navigation, /admin/blocks, /admin/redirects, /admin/content",
      "/admin/reports > /admin/reports/marketing, /admin/reports/stock, /admin/analytics",
    ]);
  });

  it("gives a website its content as main entries and no shop at all", () => {
    const tree = buildSidebarTree(website, "website", "super_admin");
    expect(shape(tree)).toEqual([
      "/admin/dashboard",
      "/admin/articles > /admin/categories, /admin/comments",
      "/admin/pages > /admin/navigation, /admin/blocks, /admin/redirects, /admin/content",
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
      "group:content > /admin/articles, /admin/pages, /admin/media, /admin/categories, /admin/comments, /admin/forms, /admin/navigation, /admin/blocks, /admin/redirects, /admin/content",
      "/admin/analytics",
    ]);
    // Editors cannot open Settings; Content types must still be reachable.
    expect(shape(buildSidebarTree(website, "website", "editor"))).toContain(
      "/admin/pages > /admin/navigation, /admin/blocks, /admin/redirects, /admin/content",
    );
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
    expect(at("/admin/reports/stock/movements")).toEqual([
      "/admin/reports",
      "/admin/reports/stock",
    ]);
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

describe("buildDrawerTree: every screen two taps from More (#367)", async () => {
  await import("$plugins/hello");
  await import("$plugins/shop");
  await import("$plugins/reviews");
  const roles = ["super_admin", "admin", "editor", "author"] as const;
  const setups = [
    { name: "store", plugins: ["shop", "reviews", "hello"], type: "store" },
    { name: "website", plugins: ["hello"], type: "website" },
    { name: "store, no extras", plugins: ["shop"], type: "store" },
  ] as const;

  const canSee = (it: NavItem, role: string) =>
    !it.roles || (it.roles as readonly string[]).includes(role);

  for (const setup of setups) {
    for (const role of roles) {
      const groups = listNavGroups([...setup.plugins]);
      const tree = buildDrawerTree(groups, setup.type, role);
      // A row in the drawer: a main entry (tap 2) or a sub-item, which
      // the drawer always shows open (tap 2 as well).
      const rows = new Set(
        tree.flatMap((n) => [
          ...(n.link ? [n.href as string] : []),
          ...n.children.map((c) => c.href as string),
        ]),
      );
      const aliases = new Set(
        tree.flatMap((n) => [
          ...(n.aliases ?? []),
          ...n.children.flatMap((c) => c.aliases ?? []),
        ]) as string[],
      );

      it(`${setup.name} / ${role}: lists every nav item the viewer can open`, () => {
        const missing: string[] = [];
        for (const it of groups.flatMap((g) => g.items)) {
          if (!canSee(it, role) || it.href === "/admin/profile") continue;
          // inSidebar:false items are stood for by another entry's alias
          // (Tags under "Categories & tags").
          const reachable =
            it.inSidebar === false
              ? aliases.has(it.href) || rows.has(it.href)
              : rows.has(it.href);
          if (!reachable) missing.push(it.href);
        }
        expect(missing).toEqual([]);
      });

      it(`${setup.name} / ${role}: lists every section tab`, () => {
        const sections = listSections(groups, role, {
          settings: () => "Settings",
          settingsGeneral: () => "General",
        });
        const missing = sections
          .flatMap((s) => s.tabs.map((t) => t.href as string))
          .filter((href) => !rows.has(href));
        expect(missing).toEqual([]);
      });

      it(`${setup.name} / ${role}: is two levels deep and lists each screen once`, () => {
        const all = tree.flatMap((n) => [
          ...(n.link ? [n.href] : []),
          ...n.children.map((c) => c.href),
        ]);
        expect(new Set(all).size).toBe(all.length);
        for (const n of tree) {
          for (const c of n.children) {
            expect((c as SidebarNode).children).toBeUndefined();
          }
        }
      });
    }
  }

  it("puts the Settings hub under Settings, store screens first", () => {
    const tree = buildDrawerTree(
      listNavGroups(["shop"]),
      "store",
      "super_admin",
    );
    const settings = tree.at(-1)!;
    expect(settings.href).toBe("/admin/settings");
    const kids = settings.children.map((c) => c.href);
    expect(kids.slice(0, 4)).toEqual([
      "/admin/shop/payments",
      "/admin/shop/shipping",
      "/admin/settings/locations",
      "/admin/users",
    ]);
    expect(kids).toContain("/admin/settings/seo");
    expect(kids).not.toContain("/admin/profile");
  });

  it("gives editors their hub screens as main entries (no Settings)", () => {
    const tree = buildDrawerTree(listNavGroups([]), "website", "editor");
    const hrefs = tree.map((n) => n.href);
    expect(hrefs).not.toContain("/admin/settings");
    // Content types sits under Pages (sidebar tree); Specs is promoted.
    expect(treeHrefs(tree)).toContain("/admin/content");
    expect(hrefs).toContain("/admin/specs");
  });

  it("leaves the desktop sidebar tree unchanged", () => {
    const groups = listNavGroups(["shop"]);
    const desktop = buildSidebarTree(groups, "store", "super_admin");
    const drawer = buildDrawerTree(groups, "store", "super_admin");
    expect(shape(drawer).slice(0, desktop.length)).toEqual(shape(desktop));
    expect(drawer).toHaveLength(desktop.length + 1);
  });
});
