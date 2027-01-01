/**
 * Admin entry list + search for registry collections.
 *
 * A collection can hold thousands of entries, and D1 bills (and
 * throttles) by rows read. So every query here is shaped to stay on an
 * index and never parse an entry's JSON document per keystroke:
 *
 * - **Paging** walks `entries_collection_updated_idx`
 *   (collection_id, updated_at, id), or the status index when a status
 *   tab is active, so page N reads about N × pageSize index rows and
 *   no documents.
 * - **Counts** (the tab badges and the total) come from ONE grouped
 *   COUNT over the same index, with the search applied.
 * - **Search** matches the slug (covered by the (collection_id, slug)
 *   index) or the display field through `entry_field_index`, the
 *   registry's inverted index: short text values, scanned through
 *   `entry_field_index_text_idx`, not JSON. The index is named
 *   (INDEXED BY) because after ANALYZE the planner prefers a full scan
 *   of entry_field_index when one field dominates it; the range on
 *   field_api_id reads only that field's rows.
 * - **Titles** for the page are read afterwards, by primary key, for the
 *   rows actually shown (at most one page).
 *
 * Pure functions over a minimal `ListDb`, so the integration test runs
 * them against better-sqlite3 with the real migration chain, and the
 * loader runs them against D1.
 */
import { sql, type SQL } from "drizzle-orm";
import { displayFieldOf } from "./display-field";
import type { CollectionField } from "./schema";

export interface ListDb {
  all(query: SQL): Promise<unknown[]> | unknown[];
  run(query: SQL): Promise<unknown> | unknown;
}

export const ENTRY_STATUSES = ["draft", "published", "archived"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

/** Longest search term kept; anything longer is cut, not rejected. */
export const MAX_QUERY_LENGTH = 100;

type FieldLike = Pick<CollectionField, "id" | "apiId" | "type" | "localized">;

export interface EntryListOptions {
  collectionId: string;
  fields: FieldLike[];
  /** Raw `?q=`; trimmed and capped here. */
  query?: string | null;
  status?: EntryStatus | null;
  page: number;
  pageSize: number;
  /** Whose title to show first: the admin's language, then the default. */
  locale: string;
  defaultLocale: string;
}

export interface EntryListRow {
  id: string;
  slug: string | null;
  status: EntryStatus;
  updatedAt: string;
  /** Display-field value, or null when the entry has none. */
  title: string | null;
}

export interface EntryListResult {
  rows: EntryListRow[];
  /** Rows matching the search AND the status tab. */
  total: number;
  /** Per status, with the search applied (for the tab badges). */
  counts: Record<"all" | EntryStatus, number>;
  /** apiId of the field shown as the title, or null (slug only). */
  displayField: string | null;
}

/** Escape LIKE wildcards so a literal % or _ can't widen the match. */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function normaliseQuery(raw: string | null | undefined): string {
  return (raw ?? "").trim().slice(0, MAX_QUERY_LENGTH);
}

/**
 * WHERE clause for one collection's entries matching `query` (substring,
 * case-insensitive for Latin letters, exact for Thai) on the slug or the
 * display field. `e` is the entries alias.
 */
function matchClause(
  collectionId: string,
  query: string,
  displayApiId: string | null,
): SQL {
  const base = sql`e.collection_id = ${collectionId}`;
  if (!query) return base;
  const pattern = `%${escapeLike(query)}%`;
  if (!displayApiId) {
    return sql`${base} AND e.slug LIKE ${pattern} ESCAPE '\\'`;
  }
  return sql`${base} AND (
    e.slug LIKE ${pattern} ESCAPE '\\'
    OR e.id IN (
      SELECT i.entry_id FROM entry_field_index AS i
        INDEXED BY entry_field_index_text_idx
      WHERE i.field_api_id = ${displayApiId}
        AND i.value_text LIKE ${pattern} ESCAPE '\\'
    )
  )`;
}

export async function listEntries(
  db: ListDb,
  opts: EntryListOptions,
): Promise<EntryListResult> {
  const query = normaliseQuery(opts.query);
  const display = displayFieldOf(opts.fields);
  const displayApiId = display?.apiId ?? null;
  const where = matchClause(opts.collectionId, query, displayApiId);

  // One grouped COUNT gives the total for every tab at once.
  const countRows = (await db.all(sql`
    SELECT e.status AS status, COUNT(*) AS n
    FROM entries AS e
    WHERE ${where}
    GROUP BY e.status
  `)) as Array<{ status: string; n: number }>;
  const counts: Record<"all" | EntryStatus, number> = {
    all: 0,
    draft: 0,
    published: 0,
    archived: 0,
  };
  for (const r of countRows) {
    const n = Number(r.n) || 0;
    counts.all += n;
    if ((ENTRY_STATUSES as readonly string[]).includes(r.status)) {
      counts[r.status as EntryStatus] += n;
    }
  }
  const total = opts.status ? counts[opts.status] : counts.all;

  const pageSize = Math.max(1, Math.min(opts.pageSize, 200));
  const offset = (Math.max(1, opts.page) - 1) * pageSize;
  const statusClause = opts.status
    ? sql` AND e.status = ${opts.status}`
    : sql``;

  const pageRows =
    offset >= total
      ? []
      : ((await db.all(sql`
          SELECT e.id AS id, e.slug AS slug, e.status AS status,
                 e.updated_at AS updated_at
          FROM entries AS e
          WHERE ${where}${statusClause}
          ORDER BY e.updated_at DESC, e.id DESC
          LIMIT ${pageSize} OFFSET ${offset}
        `)) as Array<{
          id: string;
          slug: string | null;
          status: EntryStatus;
          updated_at: string;
        }>);

  const titles = display
    ? await loadTitles(
        db,
        pageRows.map((r) => r.id),
        display,
        opts.locale,
        opts.defaultLocale,
      )
    : new Map<string, string>();

  return {
    rows: pageRows.map((r) => ({
      id: r.id,
      slug: r.slug,
      status: r.status,
      updatedAt: r.updated_at,
      title: titles.get(r.id) ?? null,
    })),
    total,
    counts,
    displayField: displayApiId,
  };
}

/**
 * Display-field values for up to one page of entries, by primary key.
 * json_extract runs only on these rows. Localized fields prefer the
 * admin's language, then the default locale, then any locale.
 */
export async function loadTitles(
  db: ListDb,
  ids: string[],
  display: Pick<CollectionField, "apiId" | "localized">,
  locale: string,
  defaultLocale: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  const path = `$.${display.apiId}`;
  // D1 binds at most 100 parameters per statement.
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const idList = sql.join(
      chunk.map((id) => sql`${id}`),
      sql`, `,
    );
    if (!display.localized) {
      const rows = (await db.all(sql`
        SELECT id AS entry_id, json_extract(data_json, ${path}) AS title
        FROM entries WHERE id IN (${idList})
      `)) as Array<{ entry_id: string; title: unknown }>;
      for (const r of rows) {
        if (typeof r.title === "string" && r.title.trim()) {
          out.set(r.entry_id, r.title.trim());
        }
      }
      continue;
    }
    const rows = (await db.all(sql`
      SELECT entry_id, locale, json_extract(data_json, ${path}) AS title
      FROM entry_localizations WHERE entry_id IN (${idList})
    `)) as Array<{ entry_id: string; locale: string; title: unknown }>;
    const rank = (l: string) =>
      l === locale ? 0 : l === defaultLocale ? 1 : 2;
    const best = new Map<string, { rank: number; title: string }>();
    for (const r of rows) {
      if (typeof r.title !== "string" || !r.title.trim()) continue;
      const cur = best.get(r.entry_id);
      const rk = rank(r.locale);
      if (!cur || rk < cur.rank) {
        best.set(r.entry_id, { rank: rk, title: r.title.trim() });
      }
    }
    for (const [id, v] of best) out.set(id, v.title);
  }
  return out;
}

/**
 * Rebuild the inverted-index rows for a collection's display field.
 *
 * Entries written through RegistryService get these rows on every save.
 * Entries loaded some other way (a raw SQL import, an old seed script)
 * have none, so search cannot find them by title. This fills them in
 * with two set-based statements: one pass over the collection, run on
 * demand by an editor, never per request.
 *
 * Returns how many rows were written.
 */
export async function rebuildDisplayIndex(
  db: ListDb,
  collectionId: string,
  fields: FieldLike[],
): Promise<number> {
  const display = displayFieldOf(fields);
  if (!display) return 0;
  const path = `$.${display.apiId}`;
  await db.run(sql`
    DELETE FROM entry_field_index
    WHERE field_api_id = ${display.apiId}
      AND entry_id IN (SELECT id FROM entries WHERE collection_id = ${collectionId})
  `);
  if (display.localized) {
    await db.run(sql`
      INSERT INTO entry_field_index (entry_id, field_api_id, locale, value_text)
      SELECT l.entry_id, ${display.apiId}, l.locale, json_extract(l.data_json, ${path})
      FROM entry_localizations AS l
      JOIN entries AS e ON e.id = l.entry_id
      WHERE e.collection_id = ${collectionId}
        AND json_type(l.data_json, ${path}) = 'text'
    `);
  } else {
    await db.run(sql`
      INSERT INTO entry_field_index (entry_id, field_api_id, locale, value_text)
      SELECT e.id, ${display.apiId}, NULL, json_extract(e.data_json, ${path})
      FROM entries AS e
      WHERE e.collection_id = ${collectionId}
        AND json_type(e.data_json, ${path}) = 'text'
    `);
  }
  const [row] = (await db.all(sql`
    SELECT COUNT(*) AS n FROM entry_field_index AS i
    JOIN entries AS e ON e.id = i.entry_id
    WHERE e.collection_id = ${collectionId}
      AND i.field_api_id = ${display.apiId}
  `)) as Array<{ n: number }>;
  return Number(row?.n ?? 0);
}

// ─── ⌘K ─────────────────────────────────────────────────────

export type AdminEntryHit = {
  id: string;
  collection: string;
  title: string;
  slug: string | null;
  status: string;
};

interface CollectionLike {
  id: string;
  apiId: string;
  kind: string;
  fields: FieldLike[];
}

/**
 * Entries across every addressable collection whose display field
 * contains `query`, for the ⌘K palette. One indexed query over
 * `entry_field_index` (no JSON), capped; component collections are left
 * out because they have no editor of their own.
 */
export async function searchAdminEntries(
  db: ListDb,
  query: string,
  collections: CollectionLike[],
  limit = 5,
  locale = "en",
): Promise<AdminEntryHit[]> {
  const q = normaliseQuery(query);
  if (q.length < 2) return [];
  const lim = Math.max(1, Math.min(limit, 20));

  // Which field names each collection is titled by.
  const displayByCollection = new Map<string, string>();
  const apiIdByCollection = new Map<string, string>();
  for (const c of collections) {
    if (c.kind === "component") continue;
    const d = displayFieldOf(c.fields);
    if (!d) continue;
    displayByCollection.set(c.id, d.apiId);
    apiIdByCollection.set(c.id, c.apiId);
  }
  const fieldNames = [...new Set(displayByCollection.values())];
  if (fieldNames.length === 0) return [];

  const pattern = `%${escapeLike(q)}%`;
  const rows = (await db.all(sql`
    SELECT e.id AS id, e.collection_id AS collection_id, e.slug AS slug,
           e.status AS status, i.field_api_id AS field_api_id,
           i.locale AS locale, i.value_text AS title
    FROM entry_field_index AS i INDEXED BY entry_field_index_text_idx
    JOIN entries AS e ON e.id = i.entry_id
    WHERE i.field_api_id IN (${sql.join(
      fieldNames.map((f) => sql`${f}`),
      sql`, `,
    )})
      AND i.value_text LIKE ${pattern} ESCAPE '\\'
    LIMIT ${lim * 8}
  `)) as Array<{
    id: string;
    collection_id: string;
    slug: string | null;
    status: string;
    field_api_id: string;
    locale: string | null;
    title: string;
  }>;

  // Keep rows whose field IS that collection's display field, one per
  // entry, preferring the admin's language.
  const best = new Map<string, { rank: number; hit: AdminEntryHit }>();
  for (const r of rows) {
    if (displayByCollection.get(r.collection_id) !== r.field_api_id) continue;
    const rank = r.locale === null || r.locale === locale ? 0 : 1;
    const cur = best.get(r.id);
    if (cur && cur.rank <= rank) continue;
    best.set(r.id, {
      rank,
      hit: {
        id: r.id,
        collection: apiIdByCollection.get(r.collection_id) ?? "",
        title: r.title,
        slug: r.slug,
        status: r.status,
      },
    });
  }
  return [...best.values()].slice(0, lim).map((v) => v.hit);
}
