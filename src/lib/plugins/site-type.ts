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
