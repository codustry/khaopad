/**
 * Site type: "Website" or "Online store" (5.2).
 *
 * Not a setting of its own. The site type is a plain-language name for
 * one optional plugin, `shop`: an online store is a site with the shop
 * plugin switched on, a website is one without. Deriving it from
 * `enabledPlugins` (rather than storing a `siteType` key) means there is
 * one source of truth, no migration, and Settings → Features keeps
 * working exactly as before: switching the shop on there turns the site
 * into a store, and the label follows.
 *
 * Import-free on purpose, like `./optional`: it is used by the first-run
 * setup action (server), the settings page and the dashboard (client).
 */
import { normalizeEnabledPlugins, type OptionalPluginSlug } from "./optional";

export const SITE_TYPES = ["website", "store"] as const;

export type SiteType = (typeof SITE_TYPES)[number];

/** The optional plugin a store adds. */
export const STORE_PLUGIN_SLUG = "shop" satisfies OptionalPluginSlug;

/** Form field name used by the first-run setup choice. */
export const SITE_TYPE_FIELD = "site_type";

export function isSiteType(value: unknown): value is SiteType {
  return (SITE_TYPES as ReadonlyArray<unknown>).includes(value);
}

/**
 * Read a submitted choice. Anything unexpected (missing field, forged
 * value) falls back to `website`, which matches the engine default of
 * "no optional plugin enabled".
 */
export function parseSiteType(value: unknown): SiteType {
  const v = typeof value === "string" ? value.trim() : value;
  return isSiteType(v) ? v : "website";
}

/** What the site is, given the enabled optional plugins. */
export function siteTypeFromPlugins(
  enabled: ReadonlyArray<string> | null | undefined,
): SiteType {
  return enabled?.includes(STORE_PLUGIN_SLUG) ? "store" : "website";
}

/**
 * The enabled-plugins list after choosing `type`, or `null` when the
 * choice changes nothing (so the caller writes nothing).
 *
 * Only the shop slug is touched: any other optional plugin the site has
 * on stays on, in its original order. The input is normalized the same
 * way the settings load does, so a stale or hand-edited value is not
 * "fixed" as a side effect of a choice that did not need a write.
 */
export function pluginsForSiteType(
  current: unknown,
  type: SiteType,
): OptionalPluginSlug[] | null {
  const enabled = normalizeEnabledPlugins(current);
  const hasShop = enabled.includes(STORE_PLUGIN_SLUG);
  if (type === "store") {
    return hasShop ? null : [...enabled, STORE_PLUGIN_SLUG];
  }
  return hasShop ? enabled.filter((s) => s !== STORE_PLUGIN_SLUG) : null;
}

/** What the dashboard counts to decide whether a site is brand new. */
export interface SiteContentCounts {
  /** All articles, any status. */
  articles: number;
  /** Published pages. Seeded legal templates start as drafts, so they don't count. */
  pages: number;
  /** Shop products, any status. `null` when the shop is off or the count failed. */
  products: number | null;
  /** Shop orders, any status. `null` when the shop is off or the count failed. */
  orders: number | null;
}

/**
 * Whether the dashboard should show the single "get started" step
 * instead of its panels (#364).
 *
 * Before 5.2 this looked at articles only, so a store with orders but
 * no blog stayed "fresh" forever and its sales were never shown. A site
 * is fresh only when it has no articles and no published pages and,
 * for a store, no products and no orders. When a store's counts are
 * unknown (the query failed), it is NOT fresh: showing the panels with
 * gaps is better than hiding real sales behind a start screen.
 */
export function isFreshSite(
  counts: SiteContentCounts,
  type: SiteType,
): boolean {
  if (counts.articles > 0 || counts.pages > 0) return false;
  if (type !== "store") return true;
  if (counts.products === null || counts.orders === null) return false;
  return counts.products === 0 && counts.orders === 0;
}
