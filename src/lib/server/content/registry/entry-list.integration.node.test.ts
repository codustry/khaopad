/**
 * Admin entry list + search against real SQLite with every migration,
 * at the size the list has to survive: a collection of 3,000 entries.
 *
 * Pins:
 *   - paging reaches every entry (no 50-row ceiling), stable across pages
 *   - status tabs and the total come from one grouped count
 *   - search by title (EN and TH) and slug; LIKE wildcards are literal
 *   - the list shows the display field, in the admin's language first
 *   - raw-imported entries become searchable after rebuildDisplayIndex
 *   - a promoted title still gets inverted-index rows (so stays searchable)
 *   - the query plans stay on indexes (no table scan, no temp sort)
 *   - ⌘K finds entries across collections, skips components, caps
 */
import type Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/d1";
import { beforeAll, describe, expect, it } from "vitest";
import { RegistryService } from "./service";
import { d1Shim, migratedDatabase } from "../../testing/sqlite-d1";
import {
  listEntries,
  rebuildDisplayIndex,
  searchAdminEntries,
  type EntryListOptions,
} from "./entry-list";

const N = 3000;

let sqlite: Database.Database;
let svc: RegistryService;
let db: ReturnType<typeof drizzle>;
let productsId: string;
let fields: EntryListOptions["fields"];

function opts(extra: Partial<EntryListOptions> = {}): EntryListOptions {
  return {
    collectionId: productsId,
    fields,
    page: 1,
    pageSize: 50,
    locale: "en",
    defaultLocale: "en",
    ...extra,
  };
}

/** Bulk-load entries the way an import script does: raw SQL, no index rows. */
function rawImport(collectionId: string, count: number, prefix: string) {
  const insE = sqlite.prepare(
    `INSERT INTO entries (id, collection_id, slug, status, data_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, '{}', ?, ?)`,
  );
  const insL = sqlite.prepare(
    `INSERT INTO entry_localizations (id, entry_id, locale, data_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const statuses = ["published", "published", "draft", "archived"];
  sqlite.transaction(() => {
    for (let i = 0; i < count; i++) {
      const id = `${prefix}-${String(i).padStart(5, "0")}`;
      // Many rows share a timestamp, as imports do — paging must still
      // be a total order.
      const ts = new Date(
        Date.UTC(2026, 0, 1) + Math.floor(i / 10) * 60_000,
      ).toISOString();
      insE.run(id, collectionId, `item-${i}`, statuses[i % 4], ts, ts);
      insL.run(
        `${id}_en`,
        id,
        "en",
        JSON.stringify({ title: `Widget ${i}` }),
        ts,
        ts,
      );
      insL.run(
        `${id}_th`,
        id,
        "th",
        JSON.stringify({ title: `วิดเจ็ต ${i}` }),
        ts,
        ts,
      );
    }
  })();
}

function plan(query: string, params: unknown[]): string {
  return (
    sqlite.prepare(`EXPLAIN QUERY PLAN ${query}`).all(...params) as {
      detail: string;
    }[]
  )
    .map((r) => r.detail)
    .join("\n");
}

beforeAll(async () => {
  sqlite = migratedDatabase();
  const d1 = d1Shim(sqlite);
  db = drizzle(d1);
  svc = new RegistryService(d1, {
    supportedLocales: ["en", "th"],
    defaultLocale: "en",
  });
  await svc.createCollection({ apiId: "products", localized: true });
  await svc.addField("products", {
    apiId: "title",
    type: "text",
    localized: true,
    required: true,
  });
  await svc.addField("products", { apiId: "sku", type: "text" });
  const col = (await svc.getCollection("products"))!;
  productsId = col.id;
  fields = col.fields;

  rawImport(productsId, N, "imp");
  // Two entries saved through the service (indexed on write), newest.
  await svc.upsertEntry("products", {
    data: { sku: "A-1" },
    status: "published",
    localizations: {
      en: { title: "100% Cotton Tee" },
      th: { title: "เสื้อยืดฝ้าย" },
    },
  });
  await svc.upsertEntry("products", {
    data: { sku: "A-2" },
    localizations: { en: { title: "Linen Shirt" } },
  });
  sqlite.exec("ANALYZE");
}, 60_000);

describe("listEntries paging", () => {
  it("reaches every entry, with a total, newest first", async () => {
    const first = await listEntries(db, opts());
    expect(first.total).toBe(N + 2);
    expect(first.rows).toHaveLength(50);
    expect(first.rows[0].title).toBe("Linen Shirt");

    const lastPage = Math.ceil((N + 2) / 50);
    const last = await listEntries(db, opts({ page: lastPage }));
    expect(last.rows).toHaveLength((N + 2) % 50 || 50);
    expect(last.rows.at(-1)!.slug).toBe("item-0");

    const beyond = await listEntries(db, opts({ page: lastPage + 1 }));
    expect(beyond.rows).toEqual([]);
  });

  it("pages never overlap or skip, even with shared timestamps", async () => {
    const seen = new Set<string>();
    const pages = Math.ceil((N + 2) / 200);
    for (let p = 1; p <= pages; p++) {
      const r = await listEntries(db, opts({ page: p, pageSize: 200 }));
      for (const row of r.rows) {
        expect(seen.has(row.id)).toBe(false);
        seen.add(row.id);
      }
    }
    expect(seen.size).toBe(N + 2);
  });

  it("status tab filters rows; counts cover every tab at once", async () => {
    const r = await listEntries(db, opts({ status: "archived" }));
    expect(r.counts).toEqual({
      all: N + 2,
      published: N / 2 + 1,
      draft: N / 4 + 1,
      archived: N / 4,
    });
    expect(r.total).toBe(N / 4);
    expect(r.rows.every((x) => x.status === "archived")).toBe(true);
  });
});

describe("listEntries search", () => {
  it("raw-imported entries are found by slug before the rebuild, by title after", async () => {
    const bySlug = await listEntries(db, opts({ query: "item-2999" }));
    expect(bySlug.rows.map((r) => r.slug)).toEqual(["item-2999"]);

    const before = await listEntries(db, opts({ query: "Widget 2999" }));
    expect(before.total).toBe(0);

    const written = await rebuildDisplayIndex(db, productsId, fields);
    // N imported × 2 locales + 3 localized titles from the service.
    expect(written).toBe(N * 2 + 3);

    const after = await listEntries(db, opts({ query: "widget 2999" }));
    expect(after.rows.map((r) => r.slug)).toEqual(["item-2999"]);
    // Idempotent: a second run writes the same rows, no duplicates.
    expect(await rebuildDisplayIndex(db, productsId, fields)).toBe(written);
  });

  it("matches Thai titles and counts matches across pages", async () => {
    const r = await listEntries(db, opts({ query: "วิดเจ็ต 12" }));
    // 12, 120–129, 1200–1299 → 1 + 10 + 100
    expect(r.total).toBe(111);
    expect(r.rows).toHaveLength(50);
    const p3 = await listEntries(db, opts({ query: "วิดเจ็ต 12", page: 3 }));
    expect(p3.rows).toHaveLength(11);
  });

  it("combines search with a status tab", async () => {
    const r = await listEntries(
      db,
      opts({ query: "Widget 12", status: "draft" }),
    );
    expect(r.counts.all).toBe(111);
    expect(r.total).toBe(r.counts.draft);
    expect(r.rows.every((x) => x.status === "draft")).toBe(true);
  });

  it("treats % and _ as literal characters", async () => {
    const pct = await listEntries(db, opts({ query: "100%" }));
    expect(pct.rows.map((r) => r.title)).toEqual(["100% Cotton Tee"]);
    const under = await listEntries(db, opts({ query: "_" }));
    expect(under.total).toBe(0);
  });

  it("shows the title in the admin's language, then the default", async () => {
    const th = await listEntries(db, opts({ locale: "th", query: "shirt" }));
    // Linen Shirt has no Thai title: falls back to English.
    expect(th.rows.map((r) => r.title)).toEqual(["Linen Shirt"]);
    const tee = await listEntries(db, opts({ locale: "th", query: "cotton" }));
    expect(tee.rows.map((r) => r.title)).toEqual(["เสื้อยืดฝ้าย"]);
  });
});

describe("query plans stay on indexes", () => {
  it("page query walks entries_collection_updated_idx (no temp sort)", () => {
    const p = plan(
      `SELECT e.id FROM entries AS e WHERE e.collection_id = ?
       ORDER BY e.updated_at DESC, e.id DESC LIMIT 50 OFFSET 2950`,
      [productsId],
    );
    expect(p).toContain("entries_collection_updated_idx");
    expect(p).not.toContain("TEMP B-TREE");
  });

  it("status tab uses an index on (collection_id, status …)", () => {
    const p = plan(
      `SELECT e.id FROM entries AS e WHERE e.collection_id = ? AND e.status = ?
       ORDER BY e.updated_at DESC, e.id DESC LIMIT 50`,
      [productsId, "draft"],
    );
    expect(p).toMatch(
      /USING (COVERING )?INDEX entries_collection_(status|updated)_idx/,
    );
  });

  it("grouped count is index-only", () => {
    const p = plan(
      `SELECT e.status, COUNT(*) FROM entries AS e WHERE e.collection_id = ? GROUP BY e.status`,
      [productsId],
    );
    expect(p).toMatch(/COVERING INDEX entries_collection_status_idx/);
  });

  it("title search reads the inverted index, not entry documents", () => {
    const p = plan(
      `SELECT e.id FROM entries AS e WHERE e.collection_id = ? AND (
         e.slug LIKE ? ESCAPE '\\' OR e.id IN (
           SELECT i.entry_id FROM entry_field_index AS i
             INDEXED BY entry_field_index_text_idx
           WHERE i.field_api_id = ? AND i.value_text LIKE ? ESCAPE '\\'))
       ORDER BY e.updated_at DESC, e.id DESC LIMIT 50`,
      [productsId, "%x%", "title", "%x%"],
    );
    expect(p).toMatch(
      /SEARCH i USING INDEX entry_field_index_text_idx \(field_api_id=\?\)/,
    );
    expect(p).not.toMatch(/SCAN entry_localizations/);
    expect(p).not.toMatch(/SCAN e\b(?! USING)/);
  });
});

describe("timings at 3,000 entries (better-sqlite3, in memory)", () => {
  it("each list call stays well under D1's budget", async () => {
    const cases: [string, Partial<EntryListOptions>][] = [
      ["page 1", {}],
      ["page 60", { page: 60 }],
      ["status tab", { status: "draft", page: 10 }],
      ["search EN", { query: "widget 29" }],
      ["search TH", { query: "วิดเจ็ต 29" }],
      ["search miss", { query: "zzzz" }],
    ];
    const out: string[] = [];
    for (const [label, extra] of cases) {
      const t0 = performance.now();
      const reps = 20;
      for (let i = 0; i < reps; i++) await listEntries(db, opts(extra));
      const ms = (performance.now() - t0) / reps;
      out.push(`${label}: ${ms.toFixed(2)} ms`);
      expect(ms).toBeLessThan(100);
    }
    console.log(`[entry-list timings, ${N} entries]\n  ${out.join("\n  ")}`);
  });
});

describe("promoted display field", () => {
  it("still writes inverted-index rows for the title", async () => {
    const s2 = new RegistryService(d1Shim(sqlite), {
      supportedLocales: ["en", "th"],
      defaultLocale: "en",
    });
    await s2.createCollection({ apiId: "brands", localized: false });
    await s2.addField("brands", {
      apiId: "name",
      type: "text",
      promoted: true,
    });
    const e = await s2.upsertEntry("brands", { data: { name: "Acme Tools" } });
    const rows = sqlite
      .prepare(
        `SELECT field_api_id AS f, value_text AS v FROM entry_field_index WHERE entry_id = ?`,
      )
      .all(e.id);
    expect(rows).toEqual([{ f: "name", v: "Acme Tools" }]);
    const col = (await s2.getCollection("brands"))!;
    const r = await listEntries(db, {
      ...opts(),
      collectionId: col.id,
      fields: col.fields,
      query: "acme",
    });
    expect(r.rows.map((x) => x.title)).toEqual(["Acme Tools"]);
  });
});

describe("searchAdminEntries (⌘K)", () => {
  it("finds entries across collections, capped, one hit per entry", async () => {
    const cols = await svc.listCollectionsWithFields();
    const hits = await searchAdminEntries(db, "widget 1", cols, 5, "en");
    expect(hits).toHaveLength(5);
    expect(new Set(hits.map((h) => h.id)).size).toBe(5);
    expect(hits.every((h) => h.collection === "products")).toBe(true);
    expect(hits.every((h) => h.title.startsWith("Widget 1"))).toBe(true);

    const brand = await searchAdminEntries(db, "acme", cols, 5, "en");
    expect(brand.map((h) => [h.collection, h.title])).toEqual([
      ["brands", "Acme Tools"],
    ]);
  });

  it("prefers the admin's language and ignores short queries", async () => {
    const cols = await svc.listCollectionsWithFields();
    const th = await searchAdminEntries(db, "cotton", cols, 5, "th");
    expect(th.map((h) => h.title)).toEqual(["100% Cotton Tee"]);
    expect(await searchAdminEntries(db, "w", cols)).toEqual([]);
  });

  it("skips component collections", async () => {
    await svc.createCollection({
      apiId: "hero_block",
      kind: "component",
      localized: false,
    });
    await svc.addField("hero_block", { apiId: "title", type: "text" });
    await svc.upsertEntry("hero_block", { data: { title: "Widget hero" } });
    const cols = await svc.listCollectionsWithFields();
    const hits = await searchAdminEntries(db, "widget hero", cols, 5);
    expect(hits).toEqual([]);
  });
});
