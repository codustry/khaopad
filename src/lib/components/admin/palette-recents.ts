/**
 * Command palette recents (5.2, Tonbab's CommandPalette).
 *
 * The ⌘K palette remembers what was opened through it, so the screens
 * and records an operator returns to every day are one keystroke away:
 * with nothing typed, the palette lists them first.
 *
 * ## Storage
 *
 * localStorage only (this browser), never the server: nothing to
 * migrate, nothing to leak between staff. Keyed per site and per user
 * (`khaopad:palette-recent:v1:<host>:<userId>`), so two people sharing a
 * browser, or one person with two sites on it, do not see each other's
 * list. Capped at `RECENT_MAX` entries.
 *
 * ## What is stored
 *
 * The href, the kind, and a copy of the label and detail as they were
 * shown. A nav entry's label is looked up again from the registry when
 * it is shown (it follows the admin language); a record keeps its copy
 * until it is opened again. Entries the viewer can no longer open (role
 * changed, Shop switched off, a screen removed) are filtered out when
 * the list is shown, by the palette, not deleted here.
 *
 * Svelte-free and storage-agnostic so it can be unit tested.
 */

export const RECENT_MAX = 6;

export const RECENT_KINDS = [
  "nav",
  "order",
  "product",
  "article",
  "entry",
] as const;

export type RecentKind = (typeof RECENT_KINDS)[number];

export type RecentItem = {
  kind: RecentKind;
  href: string;
  label: string;
  detail?: string;
};

/** Storage key for one user on one site; null without a signed-in user. */
export function recentsKey(
  host: string | null | undefined,
  userId: string | null | undefined,
): string | null {
  if (!userId) return null;
  return `khaopad:palette-recent:v1:${host ?? ""}:${userId}`;
}

export function isRecentItem(value: unknown): value is RecentItem {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    (RECENT_KINDS as ReadonlyArray<unknown>).includes(v.kind) &&
    typeof v.href === "string" &&
    // Same-origin paths only: a hand-edited entry must not turn the
    // palette into an open redirect.
    v.href.startsWith("/") &&
    !v.href.startsWith("//") &&
    typeof v.label === "string" &&
    v.label.length > 0 &&
    (v.detail === undefined || typeof v.detail === "string")
  );
}

/** Parse a stored list defensively: anything malformed reads as empty. */
export function readRecents(
  raw: string | null | undefined,
  max = RECENT_MAX,
): RecentItem[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: RecentItem[] = [];
    for (const entry of parsed) {
      if (!isRecentItem(entry)) continue;
      if (out.some((r) => r.href === entry.href)) continue;
      out.push({
        kind: entry.kind,
        href: entry.href,
        label: entry.label,
        ...(entry.detail ? { detail: entry.detail } : {}),
      });
      if (out.length >= max) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Put `item` first, drop its older copy, keep at most `max`. */
export function pushRecent(
  list: ReadonlyArray<RecentItem>,
  item: RecentItem,
  max = RECENT_MAX,
): RecentItem[] {
  return [item, ...list.filter((r) => r.href !== item.href)].slice(0, max);
}
