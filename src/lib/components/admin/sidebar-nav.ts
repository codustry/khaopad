import {
  LayoutDashboard,
  FileText,
  FilePlus,
  Image as ImageIcon,
  Database,
  Folder,
  Menu as MenuIcon,
  Tag,
  Users,
  Settings,
  ScrollText,
  ShieldCheck,
  Radar,
  Puzzle,
  Inbox,
  Mail,
  MessageSquare,
  Webhook,
  KeyRound,
  Ruler,
  Plug,
  Blocks,
  UserCircle,
  TrendingUp,
  Search,
  Package,
  Bot,
  Signpost,
  CloudDownload,
} from "@lucide/svelte";
import * as m from "$lib/paraglide/messages";
import {
  listNavGroups,
  registerNavGroup,
  type NavGroup,
  type NavItem,
} from "./nav-registry";

// The registry lives in ./nav-registry; this module adds the core groups
// below. Everything is re-exported so existing imports keep working, but
// a PLUGIN should import from "$lib/components/admin/nav-registry":
// importing this module from a plugin pulls the whole core admin nav into
// every storefront page (see nav-registry.ts).
export {
  createNavRegistry,
  listNavGroups,
  pluginGroupOrder,
  registerNavGroup,
  registerNavItem,
  shopGroupOrder,
} from "./nav-registry";
export type { NavGroup, NavItem, NavRegistry } from "./nav-registry";

// ─── Core registration ─────────────────────────────────────────
// Core groups + items registered at module load. Their explicit
// `order` is what puts them above plugin groups (default 1000), NOT the
// fact that this code sits above the plugin import: that import is
// hoisted, so plugins may register first.
//
// The groups follow the operator's tasks rather than the code's
// modules (admin redesign, PR1):
//
//   main      Home: dashboard, analytics                   order 10
//   content   Content: articles, pages, media, comments, … order 20
//   shop      Shop (plugin, registers itself)               order 30
//   taxonomy  Site: navigation, blocks, categories, tags, … order 40
//   (plugins) Plugin groups                                 order 1000
//   admin     Administration: users, developer tools, …    order 2000
//
// Group ids are unchanged ("main", "taxonomy", "admin") so a plugin
// that appends with registerNavItem() still lands in a group. Hrefs are
// unchanged too. Settings and Profile stay registered here (the command
// palette lists them), but the sidebar pins them to its footer: Settings
// as the entry above the user menu, Profile inside that menu. See
// isPinnedNavHref() below.

// Both helpers below are hoisted function declarations, not `const`s,
// for the same TDZ reason as `var _registry`: the shop plugin imports
// this module and may evaluate before this line has run.

/**
 * Hrefs the sidebar renders in its pinned footer instead of in their
 * group. Still part of the registry, so ⌘K finds them.
 */
export function isPinnedNavHref(href: string): boolean {
  return href === "/admin/settings" || href === "/admin/profile";
}

/**
 * The "admin" group (users, content model, integrations, audit…) is not
 * rendered in the sidebar: its items are the cards of the Settings hub,
 * reached from the pinned Settings entry. They stay in the registry, so
 * ⌘K finds them and plugins can still add items to the group.
 */
export function isSettingsHubGroup(groupId: string): boolean {
  return groupId === "admin";
}

/** Settings hub section for an item of the settings-hub group. */
export type SettingsHubSection =
  "store" | "people" | "content_model" | "integrations" | "security" | "more";

/**
 * Is `item` the current page? Exact match or an alias wins; otherwise
 * the item counts as a section root (/admin/articles stays lit on
 * /admin/articles/new) unless a more specific item owns the sub-path
 * (Settings vs Credentials at /admin/settings/secrets).
 */
export function isNavItemActive(
  currentPath: string,
  item: Pick<NavItem, "href" | "aliases">,
  allItems: ReadonlyArray<Pick<NavItem, "href">>,
): boolean {
  const roots = [item.href, ...(item.aliases ?? [])];
  for (const root of roots) {
    if (currentPath === root) return true;
  }
  return roots.some(
    (root) =>
      currentPath.startsWith(root + "/") &&
      !allItems.some(
        (it) =>
          it.href !== root &&
          it.href.startsWith(root + "/") &&
          (currentPath === it.href || currentPath.startsWith(it.href + "/")),
      ),
  );
}

/**
 * Is the navigation in flight heading to `href`? The sidebar swaps the
 * clicked row's icon for a spinner while the next page loads (5.2, the
 * Tonbab / siloscale pattern), so a slow load still shows the tap
 * registered. Pass `navigating.to?.url` from `$app/state`. Compares the
 * path only: nav items carry no query string.
 */
export function isPendingNav(
  to: URL | null | undefined,
  href: string,
): boolean {
  if (!to) return false;
  return to.pathname === href || to.pathname === href.replace(/\/$/, "");
}

/**
 * Collapsed groups in the sidebar, as saved in localStorage: an object
 * of group id → open. Anything else (old format, a hand-edited value,
 * storage blocked) reads as "all open".
 */
export function parseGroupState(raw: string | null): Record<string, boolean> {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, open] of Object.entries(v as Record<string, unknown>)) {
      if (typeof open === "boolean") out[k] = open;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Mobile tab bar destinations, in priority order. The bar shows the
 * first four the user can see (role and plugin gating already applied
 * by the caller), then "More". With the shop on that is Home · Orders ·
 * Products · Articles; without it Home · Articles · Pages · Media.
 */
function mobileTabCandidates(): ReadonlyArray<string> {
  // A function, not a module-level const: see the TDZ notes on
  // `_registry` — nothing at module scope may be read before this
  // module's body has run.
  return [
    "/admin/dashboard",
    "/admin/shop/orders",
    "/admin/shop/products",
    "/admin/articles",
    "/admin/pages",
    "/admin/media",
  ];
}

export function mobileTabItems(
  visibleItems: ReadonlyArray<NavItem>,
  max = 4,
): NavItem[] {
  const byHref = new Map(visibleItems.map((it) => [it.href as string, it]));
  return mobileTabCandidates()
    .map((href) => byHref.get(href))
    .filter((it): it is NavItem => it !== undefined)
    .slice(0, max);
}

/**
 * Create shortcuts shown at the top of the phone drawer ("More"). Same
 * role rules as the screens they open; New product needs the shop.
 */
export function quickCreateItems(): ReadonlyArray<NavItem> {
  return [
    {
      href: "/admin/articles/new",
      label: m.cms_quick_new_article,
      icon: FileText,
    },
    {
      href: "/admin/pages/new",
      label: m.admin_quick_new_page,
      icon: FilePlus,
      roles: ["super_admin", "admin", "editor"],
    },
    {
      href: "/admin/shop/products/new",
      label: m.shop_admin_new_product,
      icon: Package,
      roles: ["super_admin", "admin", "editor"],
      plugin: "shop",
    },
  ];
}

registerNavGroup({
  id: "main",
  title: m.admin_nav_group_home,
  order: 10,
  items: [
    { href: "/admin/dashboard", label: m.cms_dashboard, icon: LayoutDashboard },
    {
      href: "/admin/analytics",
      label: m.cms_analytics,
      icon: TrendingUp,
      roles: ["super_admin", "admin", "editor"],
    },
  ],
});

registerNavGroup({
  id: "content",
  title: m.admin_nav_group_content,
  order: 20,
  items: [
    { href: "/admin/articles", label: m.cms_articles, icon: FileText },
    {
      href: "/admin/pages",
      label: m.cms_pages,
      icon: FilePlus,
      roles: ["super_admin", "admin", "editor"],
    },
    { href: "/admin/media", label: m.cms_media, icon: ImageIcon },
    {
      href: "/admin/categories",
      label: m.admin_nav_categories_tags,
      icon: Folder,
      aliases: ["/admin/tags"],
    },
    { href: "/admin/tags", label: m.cms_tags, icon: Tag, inSidebar: false },
    {
      href: "/admin/comments",
      label: m.cms_comments,
      icon: MessageSquare,
      roles: ["super_admin", "admin", "editor"],
    },
    {
      href: "/admin/forms",
      label: m.cms_forms,
      icon: Inbox,
      roles: ["super_admin", "admin", "editor"],
    },
  ],
});

registerNavGroup({
  id: "taxonomy",
  title: m.admin_nav_group_site,
  order: 40,
  items: [
    {
      href: "/admin/navigation",
      label: m.cms_navigation,
      icon: MenuIcon,
      roles: ["super_admin", "admin", "editor"],
    },
    {
      href: "/admin/blocks",
      label: m.cms_blocks,
      icon: Puzzle,
      roles: ["super_admin", "admin", "editor"],
    },
    {
      href: "/admin/redirects",
      label: m.cms_redirects,
      icon: Signpost,
      roles: ["super_admin", "admin", "editor"],
    },
    {
      href: "/admin/subscribers",
      label: m.cms_subscribers,
      icon: Mail,
      roles: ["super_admin", "admin"],
    },
  ],
});

// Everything here moves into the Settings hub in a later PR (users,
// content model, developer tools, credentials). Until then the group
// renders collapsed at the bottom of the list, below plugins.
registerNavGroup({
  id: "admin",
  title: m.admin_nav_group_admin,
  order: 2000,
  items: [
    {
      href: "/admin/users",
      label: m.cms_users,
      icon: Users,
      roles: ["super_admin", "admin"],
    },
    {
      // Phase 4 (#68): user-defined content types. Editors see this too
      // (#125): the entry-editing routes beneath the index already admit
      // editors. The index renders read-only for editors; DEFINING a
      // type (a schema change) remains admin-gated at the action level.
      href: "/admin/content",
      label: m.admin_nav_content_types,
      icon: Database,
      roles: ["super_admin", "admin", "editor"],
    },
    {
      // Phase 3 (#88/#130): typed spec/attribute definitions. Editors can
      // view; create/delete actions are admin-gated server-side.
      href: "/admin/specs",
      label: m.admin_nav_specs,
      icon: Ruler,
      roles: ["super_admin", "admin", "editor"],
    },
    {
      href: "/admin/webhooks",
      label: m.cms_webhooks,
      icon: Webhook,
      roles: ["super_admin", "admin"],
    },
    {
      href: "/admin/api-keys",
      label: m.cms_api_keys,
      icon: KeyRound,
      roles: ["super_admin", "admin"],
    },
    {
      // Search synonyms (0050): term groups that widen storefront
      // product and article search. Same gate as site settings.
      href: "/admin/settings/search",
      label: m.admin_synonyms_title,
      icon: Search,
      roles: ["super_admin", "admin"],
    },
    {
      // Secret VALUES are super_admin only; admins see the Connections
      // status page instead.
      href: "/admin/settings/secrets",
      label: m.admin_nav_credentials,
      icon: KeyRound,
      roles: ["super_admin"],
    },
    {
      // One-click engine update (docs/UPDATING.md). super_admin only:
      // Prepare and Publish change the code the site runs.
      href: "/admin/settings/updates",
      label: m.admin_nav_updates,
      icon: CloudDownload,
      roles: ["super_admin"],
    },
    {
      // Connectors phase 1: installed connections (Tonbab, imports) with
      // status, activity and the error inbox.
      href: "/admin/settings/apps",
      label: m.admin_apps_title,
      icon: Blocks,
      roles: ["super_admin", "admin"],
    },
    {
      // #160 Phase E — commerce-network pairing (Tonbab sync). Guide +
      // live status only; the secret VALUES stay on the super_admin
      // Credentials page.
      href: "/admin/settings/connections",
      label: m.cms_connections,
      icon: Plug,
      roles: ["super_admin", "admin"],
    },
    {
      // robots.txt AI-crawler rules and the /agents.md + /llms.txt text.
      href: "/admin/settings/seo",
      label: m.seo_settings_title,
      icon: Bot,
      roles: ["super_admin", "admin"],
    },
    {
      href: "/admin/audit",
      label: m.cms_audit,
      icon: ScrollText,
      roles: ["super_admin", "admin"],
    },
    {
      // PDPA consent v2: consent records, policy version, data-subject
      // requests.
      href: "/admin/privacy",
      label: m.cms_privacy,
      icon: ShieldCheck,
      roles: ["super_admin", "admin"],
    },
    {
      // Consent-gated marketing pixels + server-side conversions.
      href: "/admin/settings/pixels",
      label: m.admin_pixels_title,
      icon: Radar,
      roles: ["super_admin", "admin"],
    },
    // Pinned to the sidebar footer (isPinnedNavHref); listed for ⌘K.
    {
      href: "/admin/settings",
      label: m.cms_settings,
      icon: Settings,
      roles: ["super_admin", "admin"],
    },
    {
      // Self-service profile + password change. Deliberately has NO
      // `roles` restriction: every staff role must be able to change its
      // own password, and an author cannot reach /admin/users at all.
      href: "/admin/profile",
      label: m.cms_profile,
      icon: UserCircle,
    },
  ],
});

/**
 * @deprecated Use `listNavGroups()` — the direct array export captured
 * groups at module load time and missed plugin registrations that
 * happened after import. Kept as a live getter (Proxy) so old imports
 * still work and always see the current set.
 */
export const navGroups = new Proxy([] as NavGroup[], {
  get(_t, prop, receiver) {
    return Reflect.get(listNavGroups(), prop, receiver);
  },
  has(_t, prop) {
    return Reflect.has(listNavGroups(), prop);
  },
  ownKeys(_t) {
    return Reflect.ownKeys(listNavGroups());
  },
  getOwnPropertyDescriptor(_t, prop) {
    return Object.getOwnPropertyDescriptor(listNavGroups(), prop);
  },
});

// ─── Plugin side-effect imports ─────────────────────────────────
// ES imports are hoisted, so this can run BEFORE the core
// registrations above despite its position; `order` and the pending
// queue in createNavRegistry() make that harmless. This import runs in BOTH client + server bundles because sidebar-nav.ts
// is imported by Sidebar.svelte (a browser component) — which was the
// original bug fix: plugin registrations that only ran server-side
// vanished after client hydration.
/**
 * Settings hub section for an item of the settings-hub group. Below the
 * core registration so the registry entries stay the first mention of
 * each href in this file. Hoisted, so callable from anywhere.
 */
export function settingsHubSection(href: string): SettingsHubSection {
  if (href.startsWith("/admin/shop/") || href === "/admin/settings/locations") {
    return "store";
  }
  if (href === "/admin/users") return "people";
  if (href === "/admin/content" || href === "/admin/specs") {
    return "content_model";
  }
  if (
    href === "/admin/webhooks" ||
    href === "/admin/api-keys" ||
    href.startsWith("/admin/settings/")
  ) {
    return "integrations";
  }
  if (href === "/admin/audit" || href === "/admin/privacy") return "security";
  return "more";
}

import "$lib/plugins/registrations";
