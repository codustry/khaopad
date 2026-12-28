/**
 * Section tabs (5.2, Tonbab's `SectionTabs` pattern).
 *
 * An admin area with several sibling screens (Shop: Orders · Products ·
 * Discounts …; Settings: General · SEO · Search …) shows them as a tab
 * row on each of those screens, so a sibling is one tap away on a phone
 * instead of More → drawer → screen.
 *
 * The tabs come from the nav registry, so role and plugin gating are the
 * sidebar's own and a plugin that adds a screen to the Shop group gets a
 * tab for free. Pure and Svelte-free (labels stay thunks) so it can be
 * unit tested against a registry built in the test.
 *
 * A tab row shows only on a page that IS one of its tabs (exact path):
 * a detail screen such as an order keeps its back link instead.
 */
import type { Pathname } from "$app/types";
import type { NavGroup, NavItem } from "./sidebar-nav";

export type SectionTab = { href: Pathname; label: () => string };

export type Section = {
  id: string;
  /** Names the tab row for screen readers (the area). */
  label: () => string;
  tabs: SectionTab[];
  /**
   * Show the row on phones only. The Shop row repeats the sidebar's
   * sub-items (Orders › Slip review, Products › Collections, …), so from
   * lg, where the sidebar is on screen, it would say everything twice.
   */
  phoneOnly?: boolean;
};

type Role = NonNullable<NavItem["roles"]>[number];

/** Settings sub-pages, in the order an owner reaches for them. */
const SETTINGS_ORDER = [
  "/admin/settings",
  "/admin/settings/seo",
  "/admin/settings/search",
  "/admin/settings/pixels",
  "/admin/settings/apps",
  "/admin/settings/connections",
  "/admin/settings/secrets",
  "/admin/settings/updates",
];

/** Strip a trailing slash (but keep "/"). */
export function normalizePath(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

function visible(item: NavItem, role: string | null | undefined): boolean {
  if (item.inSidebar === false) return false;
  if (!item.roles) return true;
  return role ? item.roles.includes(role as Role) : false;
}

/**
 * Every tabbed area the viewer can see. `groups` must already be gated
 * by the site's enabled plugins (`listNavGroups(enabledPlugins)`).
 */
export function listSections(
  groups: ReadonlyArray<NavGroup>,
  role: string | null | undefined,
  labels: { settings: () => string; settingsGeneral: () => string },
): Section[] {
  const sections: Section[] = [];

  // Shop: the plugin's own sidebar group, as the sidebar shows it.
  const shop = groups.find((g) => g.id === "shop");
  if (shop) {
    sections.push({
      id: "shop",
      label: shop.title,
      phoneOnly: true,
      tabs: shop.items
        .filter((it) => visible(it, role))
        .map((it) => ({ href: it.href, label: it.label })),
    });
  }

  // Settings: the page itself plus every registered screen under
  // /admin/settings/, wherever it is registered (the hub group today).
  const all = groups.flatMap((g) => g.items);
  const settingsRoot = all.find((it) => it.href === "/admin/settings");
  if (settingsRoot && visible(settingsRoot, role)) {
    const subs = all.filter(
      (it) => it.href.startsWith("/admin/settings/") && visible(it, role),
    );
    const rank = (href: string) => {
      const i = SETTINGS_ORDER.indexOf(href);
      return i === -1 ? SETTINGS_ORDER.length : i;
    };
    const seen = new Set<string>();
    const tabs: SectionTab[] = [
      { href: "/admin/settings", label: labels.settingsGeneral },
    ];
    for (const it of [...subs].sort((a, b) => rank(a.href) - rank(b.href))) {
      if (seen.has(it.href)) continue;
      seen.add(it.href);
      tabs.push({ href: it.href, label: it.label });
    }
    sections.push({ id: "settings", label: labels.settings, tabs });
  }

  return sections;
}

/**
 * The tab row for `pathname`, or null. Null as well when only one tab
 * would show: a row of one is not navigation.
 */
export function sectionFor(
  sections: ReadonlyArray<Section>,
  pathname: string,
): { section: Section; current: SectionTab } | null {
  const path = normalizePath(pathname);
  for (const section of sections) {
    if (section.tabs.length < 2) continue;
    const current = section.tabs.find((t) => t.href === path);
    if (current) return { section, current };
  }
  return null;
}

/**
 * Context key: the admin layout resolves the current tab row (it already
 * reads the nav registry for the top-bar crumb) and hands it to `Page`.
 *
 * Through context rather than an import because `Page` is exported from
 * the `$lib/components/admin` barrel: importing `sidebar-nav` there would
 * put the plugin-registration cycle behind every admin import, the
 * failure the barrel's CommandPalette note describes.
 */
export const SECTION_TABS_CONTEXT = Symbol("khaopad.admin.section-tabs");

export type SectionTabsContext = {
  readonly current: { section: Section; current: SectionTab } | null;
};
