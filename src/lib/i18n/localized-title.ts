/**
 * The title to show for a content record in the admin: the admin's own
 * language first, then the other one, then the fallback (usually the
 * slug). A Thai admin used to see English titles everywhere even when a
 * Thai localization existed.
 */
export function localizedTitle(
  localizations: Partial<Record<string, { title?: string | null } | undefined>>,
  locale: string,
  fallback: string,
): string {
  const order = locale === "th" ? ["th", "en"] : ["en", "th"];
  for (const l of order) {
    const t = localizations[l]?.title?.trim();
    if (t) return t;
  }
  return fallback;
}
