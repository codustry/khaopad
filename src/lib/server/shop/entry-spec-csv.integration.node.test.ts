/**
 * #386: the spec CSV import for registry entries — matched by collection
 * API id + entry slug, same preview → apply rules as shop products.
 * Real migrations over SQLite.
 */
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { AttributeService } from "$lib/server/content/attributes/service";
import {
  ENTRY_SPEC_CSV_HEADER,
  applySpecImport,
  exportEntrySpecValuesCsv,
  parseSpecCsv,
  planSpecImport,
  publicSpecPlan,
} from "./spec-csv";

let sqlite: Database.Database;
let d1: D1Database;
let service: AttributeService;

beforeEach(async () => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  service = new AttributeService(d1, {
    supportedLocales: ["en", "th"],
    defaultLocale: "en",
  });
  sqlite.exec(`
    INSERT INTO users (id, name, email, email_verified, role, created_at, updated_at)
      VALUES ('u1', 'Admin', 'a@example.com', 1, 'admin', '2026-01-01', '2026-01-01');
    INSERT INTO collections (id, api_id, created_at, updated_at) VALUES
      ('c_pumps', 'pumps', 'n', 'n'), ('c_fans', 'fans', 'n', 'n');
    INSERT INTO entries (id, collection_id, slug, status, created_at, updated_at) VALUES
      ('e_a100', 'c_pumps', 'a100', 'published', 'n', 'n'),
      ('e_fan_a100', 'c_fans', 'a100', 'published', 'n', 'n'),
      ('e_noslug', 'c_pumps', NULL, 'draft', 'n', 'n');
    INSERT INTO entry_localizations (id, entry_id, locale, data_json, created_at, updated_at)
      VALUES ('l1', 'e_a100', 'en', '{"title":"A100 pump"}', 'n', 'n');
  `);
  await service.createAttribute({
    key: "flow_rate",
    dataType: "measurement",
    measureFamily: "flow",
  });
  await service.createAttribute({ key: "note", dataType: "text" });
  await service.createFamily({ key: "pump" });
  await service.addAttributeToFamily("pump", "flow_rate");
});

const CSV = [
  ENTRY_SPEC_CSV_HEADER.join(","),
  "pumps,a100,pump,flow_rate,63,,m3/h,50hz,",
  "pumps,A100,,note,Quiet,,,,en",
  "fans,a100,,flow_rate,10,,m3/h,,",
  "pumps,missing,,flow_rate,1,,m3/h,,",
  ",a100,,flow_rate,1,,m3/h,,",
].join("\n");

describe("parseSpecCsv (entry)", () => {
  it("needs both a collection and an entry column", () => {
    expect(parseSpecCsv("entry,attribute,value\na,b,1", "entry")).toEqual({
      ok: false,
      error: "no_match_column",
    });
    // A product file is not an entry file.
    expect(parseSpecCsv("sku,attribute,value\nX,b,1", "entry")).toMatchObject({
      ok: false,
    });
    const r = parseSpecCsv(
      "Content type,Slug,Attribute,Value\npumps,A100,note,hi",
      "entry",
    );
    expect(r.ok && r.rows[0]).toMatchObject({
      collection: "pumps",
      entry: "a100",
      attribute: "note",
    });
  });

  it("product files still parse as before", () => {
    const r = parseSpecCsv("slug,attribute,value\nDRV40,note,x");
    expect(r.ok && r.rows[0]).toMatchObject({ slug: "drv40", entry: "" });
  });
});

describe("entry spec import", () => {
  it("previews without writing, matching per collection", async () => {
    const parsed = parseSpecCsv(CSV, "entry");
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = await planSpecImport(d1, service, parsed.rows, "en", "entry");
    expect(plan.entityType).toBe("entry");
    expect(plan.rows.map((r) => [r.line, r.ref, r.kind, r.error])).toEqual([
      [2, "pumps/a100", "create", null],
      [3, "pumps/a100", "create", null],
      [4, "fans/a100", "create", null],
      [5, "pumps/missing", "error", "entry_not_found"],
      [6, "/a100", "error", "no_key"],
    ]);
    // The entry's title when it has one, else its slug.
    expect(plan.rows[0].productTitle).toBe("A100 pump");
    expect(plan.rows[2].productTitle).toBe("a100");
    expect(plan.familyChanges).toBe(1);
    const count = sqlite
      .prepare(`SELECT count(*) AS n FROM attribute_values`)
      .get() as { n: number };
    expect(count.n).toBe(0);
    // Internals never reach the page.
    expect(publicSpecPlan(plan).rows[0]).not.toHaveProperty("productId");
  });

  it("applies to the right entries, audits, and a re-import is unchanged", async () => {
    const parsed = parseSpecCsv(CSV, "entry");
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = await planSpecImport(d1, service, parsed.rows, "en", "entry");
    const result = await applySpecImport(d1, service, plan, "u1");
    expect(result).toMatchObject({
      values: 3,
      families: 1,
      products: 2,
      failed: [],
    });
    const rows = sqlite
      .prepare(
        `SELECT entity_type AS t, entity_id AS id, qualifier AS q, locale AS l
           FROM attribute_values ORDER BY entity_id, qualifier, locale`,
      )
      .all();
    expect(rows).toEqual([
      { t: "entry", id: "e_a100", q: "*", l: "en" },
      { t: "entry", id: "e_a100", q: "50hz", l: "*" },
      { t: "entry", id: "e_fan_a100", q: "*", l: "*" },
    ]);
    expect(
      (await service.resolveEntityFamily("entry", "e_a100")).familyKey,
    ).toBe("pump");
    const audit = sqlite
      .prepare(`SELECT action FROM audit_log ORDER BY entity_id`)
      .all() as { action: string }[];
    expect(audit.map((a) => a.action)).toEqual([
      "entry.update",
      "entry.update",
    ]);

    const again = await planSpecImport(d1, service, parsed.rows, "en", "entry");
    expect(again.counts).toMatchObject({ create: 0, update: 0, unchanged: 3 });
  });

  it("exports in the entry columns and round-trips unchanged", async () => {
    const parsed = parseSpecCsv(CSV, "entry");
    if (!parsed.ok) throw new Error(parsed.error);
    await applySpecImport(
      d1,
      service,
      await planSpecImport(d1, service, parsed.rows, "en", "entry"),
      "u1",
    );
    const csv = await exportEntrySpecValuesCsv(d1, service);
    const lines = csv
      .replace(/^\uFEFF/, "")
      .split("\r\n")
      .filter(Boolean);
    expect(lines[0]).toBe(ENTRY_SPEC_CSV_HEADER.join(","));
    expect(lines).toHaveLength(4);
    const back = parseSpecCsv(csv, "entry");
    if (!back.ok) throw new Error(back.error);
    const plan = await planSpecImport(d1, service, back.rows, "en", "entry");
    expect(plan.counts).toMatchObject({ create: 0, update: 0, error: 0 });
  });
});
