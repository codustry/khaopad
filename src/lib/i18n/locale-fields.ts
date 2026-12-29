/**
 * #202 — per-locale form fields driven by the site's `supportedLocales`.
 *
 * A setting such as the homepage hero title is stored as a locale map
 * (`{ en: "…", th: "…", de: "…" }`). The admin form must offer one field
 * per supported locale and build the map by iterating that list, never by
 * naming `en` and `th`. These helpers are shared by the Svelte side
 * (ordering, labels, tab state) and the form actions (parsing), so both
 * agree on which locales exist and how a field is named.
 *
 * Field naming: `${prefix}_${locale}`, e.g. `hero_title_de`.
 */

/** BCP 47-ish code: `de`, `zh`, `pt-br`, `zh-hant`. Lower-case only. */
const LOCALE_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;

export function isLocaleCode(value: string): boolean {
  return LOCALE_CODE.test(value);
}

/**
 * Parse a comma-separated locale list ("en, th,de") into clean, unique,
 * lower-case codes. Anything that is not a locale code is dropped, so a
 * half-typed entry never becomes a field name.
 */
export function parseLocaleList(input: string | readonly string[]): string[] {
  const parts = typeof input === "string" ? input.split(",") : input;
  const out: string[] = [];
  for (const raw of parts) {
    const code = String(raw).trim().toLowerCase();
    if (code && isLocaleCode(code) && !out.includes(code)) out.push(code);
  }
  return out;
}

/**
 * Order locales for an editor: Thai first (Khao Pad is Thailand-first),
 * then the site's default locale, then the rest in configured order.
 */
export function orderLocales(
  locales: readonly string[],
  defaultLocale?: string,
): string[] {
  const list = parseLocaleList(locales);
  const head: string[] = [];
  if (list.includes("th")) head.push("th");
  if (
    defaultLocale &&
    list.includes(defaultLocale) &&
    !head.includes(defaultLocale)
  )
    head.push(defaultLocale);
  return [...head, ...list.filter((l) => !head.includes(l))];
}

export type LocaleMap = Record<string, string>;

/** Read a stored locale map defensively (settings rows are JSON). */
export function toLocaleMap(value: unknown): LocaleMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: LocaleMap = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "string" && v.trim()) out[k] = v;
  }
  return out;
}

export function localeFieldName(prefix: string, locale: string): string {
  return `${prefix}_${locale}`;
}

type FormLike = {
  has(name: string): boolean;
  get(name: string): FormDataEntryValue | null;
};

/**
 * Build a locale map from a form post.
 *
 * - Every locale in `locales` whose field was POSTED is read: a value sets
 *   it, a blank clears it.
 * - A locale whose field was NOT posted keeps its `existing` value. That
 *   covers a locale removed from `supportedLocales` (its copy is kept in
 *   case it is added back) and a form that only renders some locales.
 * - Field names outside `locales` are ignored, so a forged field cannot
 *   create an arbitrary key.
 *
 * Returns `undefined` when the result is empty so the settings row is
 * deleted rather than stored as `{}`.
 */
export function readLocaleMap(
  form: FormLike,
  prefix: string,
  locales: readonly string[],
  existing?: unknown,
  opts: { maxLength?: number } = {},
): LocaleMap | undefined {
  const out: LocaleMap = { ...toLocaleMap(existing) };
  for (const loc of parseLocaleList(locales)) {
    const name = localeFieldName(prefix, loc);
    if (!form.has(name)) continue;
    let v = String(form.get(name) ?? "").trim();
    if (opts.maxLength && v.length > opts.maxLength)
      v = v.slice(0, opts.maxLength);
    if (v) out[loc] = v;
    else delete out[loc];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Text a visitor in `locale` actually sees: their own value, else the
 * first non-empty value along `fallbacks` (the public pages use `en`).
 * `null` means nothing is set and the page uses its built-in copy.
 */
export function resolveLocaleText(
  map: LocaleMap,
  locale: string,
  fallbacks: readonly string[] = ["en"],
): { text: string; from: string } | null {
  for (const loc of [locale, ...fallbacks]) {
    const v = map[loc]?.trim();
    if (v) return { text: v, from: loc };
  }
  return null;
}

/**
 * Completeness of one locale across a group of fields (e.g. hero title +
 * subtitle): `complete` when every field has a value, `untranslated` when
 * some or none do but another locale has content (visitors get a
 * fallback), `empty` when the whole group is blank everywhere.
 */
export function localeGroupState(
  maps: readonly LocaleMap[],
  locale: string,
): "complete" | "untranslated" | "empty" {
  const anyContent = maps.some((m) => Object.values(m).some((v) => v?.trim()));
  if (!anyContent) return "empty";
  return maps.every((m) => m[locale]?.trim()) ? "complete" : "untranslated";
}

/**
 * Human name of a locale for the admin. `displayIn` is the admin UI
 * language (labels read "เยอรมัน" in a Thai admin, "German" in English);
 * falls back to the upper-cased code where Intl has no name.
 */
export function localeDisplayName(code: string, displayIn: string): string {
  try {
    const name = new Intl.DisplayNames([displayIn], { type: "language" }).of(
      code,
    );
    if (name && name.toLowerCase() !== code.toLowerCase()) return name;
  } catch {
    // Unknown or malformed code: use the code itself.
  }
  return code.toUpperCase();
}
