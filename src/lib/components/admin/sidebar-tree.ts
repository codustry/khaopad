/**
 * The sidebar as a short tree (5.2, Shopify / Tonbab pattern).
 *
 * The registry (`sidebar-nav.ts`) still holds every admin screen in
 * groups, and ⌘K, the phone tab bar and the Settings hub keep reading
 * it. The sidebar no longer lists all of it flat (about 36 rows). It
 * shows a handful of main entries with an icon; the screens that belong
 * to one of them are sub-items without an icon, shown only under the
 * section you are in.
 *
 * There are two layouts, because a site that sells nothing has no use
 * for the shop entries and its content IS the main work:
 *
 *   Online store (shop on)       Website (shop off)
 *   Home                         Home
 *   Orders › Slip review         Articles › Categories & tags, Comments
 *   Products › Collections, …    Pages › Navigation, Content blocks, Redirects,
 *                                  Content types
 *   Discounts                    Media
 *   Content › Articles, Pages, … Forms
 *   Reports › Marketing, …       Subscribers
 *                                Visitor sources
 *
 * Anything the layout does not place still shows: an item with
 * `parent` goes under that entry, anything else (a plugin's own group,
 * e.g. hello) becomes a main entry after the layout. If the viewer
 * cannot see an entry (role), its sub-items move up to the main list,
 * so a screen is never hidden just because its parent is.
 *
 * Pure and Svelte-free: tested in sidebar-tree.test.ts.
 */
import type { LucideIcon } from "@lucide/svelte";
import { LayoutList } from "@lucide/svelte";
import type { Pathname } from "$app/types";
import * as m from "$lib/paraglide/messages";
import type { SiteType } from "$lib/plugins/site-type";
import {
  isNavItemActive,
  isPinnedNavHref,
  isSettingsHubGroup,
  settingsHubSection,
  type NavGroup,
  type NavItem,
} from "./sidebar-nav";

export type SidebarNode = {
  /** Stable id: the href for a link entry, `group:<id>` for a folder. */
  id: string;
  label: () => string;
  icon: LucideIcon;
  /**
   * Where the entry goes. A folder (`link: false`) has no page of its
   * own; this is its first sub-item, used by the icon rail.
   */
  href: Pathname;
  /** `true` = the entry is a page; `false` = it only opens and closes. */
  link: boolean;
  /** A link entry keeps its item's aliases (Categories on /admin/tags). */
  aliases?: NavItem["aliases"];
  children: NavItem[];
};

type LinkSlot = { href: string; children?: ReadonlyArray<string> };
type FolderSlot = {
  folder: string;
  label: () => string;
  icon: LucideIcon;
  children: ReadonlyArray<string>;
};
type Slot = LinkSlot | FolderSlot;

// Functions, not module-level constants: the message thunks and icons
// come from modules that sit in the sidebar-nav import cycle (see the
// TDZ notes there), so nothing is read before first use.
function storeLayout(): ReadonlyArray<Slot> {
  return [
    { href: "/admin/dashboard" },
    { href: "/admin/shop/orders", children: ["/admin/shop/payments/slips"] },
    {
      href: "/admin/shop/products",
      children: [
        "/admin/shop/inventory",
        "/admin/shop/purchase-orders",
        "/admin/shop/collections",
      ],
    },
    { href: "/admin/shop/customers" },
    { href: "/admin/shop/discounts" },
    {
      folder: "content",
      label: m.admin_nav_group_content,
      icon: LayoutList,
      children: [
        "/admin/articles",
        "/admin/pages",
        "/admin/media",
        "/admin/categories",
        "/admin/comments",
        "/admin/forms",
        "/admin/subscribers",
        "/admin/navigation",
        "/admin/blocks",
        "/admin/redirects",
        "/admin/content",
      ],
    },
    {
      href: "/admin/reports",
      children: [
        "/admin/reports/marketing",
        "/admin/reports/stock",
        "/admin/analytics",
      ],
    },
  ];
}

function websiteLayout(): ReadonlyArray<Slot> {
  return [
    { href: "/admin/dashboard" },
    {
      href: "/admin/articles",
      children: ["/admin/categories", "/admin/comments"],
    },
    {
      href: "/admin/pages",
      children: [
        "/admin/navigation",
        "/admin/blocks",
        "/admin/redirects",
        "/admin/content",
      ],
    },
    { href: "/admin/media" },
    { href: "/admin/forms" },
    { href: "/admin/subscribers" },
    { href: "/admin/analytics" },
  ];
}

/**
 * Settings-hub screens that also get a sidebar row. Content types is
 * where a site's own collections live (products, team members, FAQs…),
 * so its entries are everyday editing, not a setting. Without a row,
 * editors (no Settings access) had no way to reach them on a desktop,
 * and admins had to know to look under Settings. Its schema tools stay
 * admin-only on the page itself.
 */
const SIDEBAR_FROM_HUB: ReadonlySet<string> = new Set(["/admin/content"]);

function canSee(item: NavItem, role: string | null | undefined): boolean {
  if (!item.roles) return true;
  return role ? (item.roles as readonly string[]).includes(role) : false;
}

/**
 * The sidebar entries for this site type and role. `groups` must already
 * be gated by the site's enabled plugins (`listNavGroups(enabled)`).
 * Settings, Profile and the Settings-hub group are left out: the sidebar
 * pins Settings to its footer and the hub lists the rest. The exception
 * is SIDEBAR_FROM_HUB (Content types), which is content editing.
 */
export function buildSidebarTree(
  groups: ReadonlyArray<NavGroup>,
  siteType: SiteType,
  role: string | null | undefined,
): SidebarNode[] {
  const items: NavItem[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    const hub = isSettingsHubGroup(g.id);
    for (const it of g.items) {
      if (hub && !SIDEBAR_FROM_HUB.has(it.href)) continue;
      if (it.inSidebar === false || isPinnedNavHref(it.href)) continue;
      if (!canSee(it, role) || seen.has(it.href)) continue;
      seen.add(it.href);
      items.push(it);
    }
  }
  const byHref = new Map(items.map((it) => [it.href as string, it]));
  const placed = new Set<string>();
  const take = (href: string): NavItem | undefined => {
    if (placed.has(href)) return undefined;
    const it = byHref.get(href);
    if (it) placed.add(href);
    return it;
  };

  const nodes: SidebarNode[] = [];
  const linkNode = (it: NavItem, children: NavItem[]): SidebarNode => ({
    id: it.href,
    label: it.label,
    icon: it.icon,
    href: it.href,
    link: true,
    aliases: it.aliases,
    children,
  });

  for (const slot of siteType === "store" ? storeLayout() : websiteLayout()) {
    if ("folder" in slot) {
      const children = slot.children
        .map(take)
        .filter((it): it is NavItem => it !== undefined);
      if (children.length === 0) continue;
      nodes.push({
        id: `group:${slot.folder}`,
        label: slot.label,
        icon: slot.icon,
        href: children[0].href,
        link: false,
        children,
      });
      continue;
    }
    const parent = take(slot.href);
    const children = (slot.children ?? [])
      .map(take)
      .filter((it): it is NavItem => it !== undefined);
    if (parent) {
      nodes.push(linkNode(parent, children));
    } else {
      // The viewer cannot see the entry: its screens become main entries.
      for (const child of children) nodes.push(linkNode(child, []));
    }
  }

  // Not placed by the layout: under the `parent` it names, else a main
  // entry of its own, in registry order.
  for (const it of items) {
    if (placed.has(it.href)) continue;
    placed.add(it.href);
    const host = it.parent
      ? nodes.find((n) => n.link && n.href === it.parent)
      : undefined;
    if (host) host.children.push(it);
    else nodes.push(linkNode(it, []));
  }

  return nodes;
}

const HUB_SECTION_RANK = [
  "store",
  "people",
  "content_model",
  "integrations",
  "security",
  "more",
];

/**
 * The phone drawer (the tab bar's More, #367): the sidebar tree plus
 * Settings with every Settings-hub screen as its sub-items, so each
 * screen in the registry, and each section tab, is two taps away
 * (More, then the row). The drawer shows every sub-item open; on the
 * desktop sidebar the hub stays behind the pinned Settings entry.
 *
 * When the viewer cannot open Settings (editors), the hub screens they
 * can see (Content types, Specs) become main entries instead, the same
 * rule buildSidebarTree uses for a hidden parent. Profile stays in the
 * account menu at the foot of the drawer.
 */
export function buildDrawerTree(
  groups: ReadonlyArray<NavGroup>,
  siteType: SiteType,
  role: string | null | undefined,
): SidebarNode[] {
  const nodes = buildSidebarTree(groups, siteType, role);
  const all = groups.flatMap((g) => g.items);
  const settings = all.find((it) => it.href === "/admin/settings");
  const seen = new Set<string>(treeItems(nodes).map((it) => it.href as string));
  const hub: NavItem[] = [];
  for (const g of groups) {
    if (!isSettingsHubGroup(g.id)) continue;
    for (const it of g.items) {
      if (it.inSidebar === false || isPinnedNavHref(it.href)) continue;
      if (!canSee(it, role) || seen.has(it.href)) continue;
      seen.add(it.href);
      hub.push(it);
    }
  }
  // Stable sort: hub section order, registry order inside a section.
  const rank = (it: NavItem) =>
    HUB_SECTION_RANK.indexOf(settingsHubSection(it.href));
  hub.sort((a, b) => rank(a) - rank(b));

  const asNode = (it: NavItem, children: NavItem[]): SidebarNode => ({
    id: it.href,
    label: it.label,
    icon: it.icon,
    href: it.href,
    link: true,
    aliases: it.aliases,
    children,
  });
  if (settings && canSee(settings, role)) {
    nodes.push(asNode(settings, hub));
  } else {
    for (const it of hub) nodes.push(asNode(it, []));
  }
  return nodes;
}

/** Every page the tree links to, for active-state checks. */
export function treeItems(
  nodes: ReadonlyArray<SidebarNode>,
): Array<Pick<NavItem, "href" | "aliases">> {
  const out: Array<Pick<NavItem, "href" | "aliases">> = [];
  for (const n of nodes) {
    if (n.link) out.push({ href: n.href, aliases: n.aliases });
    for (const c of n.children) out.push(c);
  }
  return out;
}

/**
 * Where the current page sits in the tree: the entry that holds it and
 * the sub-item, if the page is one. Null when the page is not in the
 * sidebar (Settings, a hub screen).
 *
 * `all` is the full registry list, so a more specific screen anywhere
 * (Payments under Settings) still claims its sub-paths.
 */
export function locateInTree(
  nodes: ReadonlyArray<SidebarNode>,
  pathname: string,
  all: ReadonlyArray<Pick<NavItem, "href">>,
): { node: SidebarNode; child: NavItem | null } | null {
  for (const n of nodes) {
    const child = n.children.find((c) => isNavItemActive(pathname, c, all));
    if (child) return { node: n, child };
  }
  for (const n of nodes) {
    if (n.link && isNavItemActive(pathname, n, all)) {
      return { node: n, child: null };
    }
  }
  return null;
}
