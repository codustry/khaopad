import Database from "better-sqlite3";
import { readFileSync, readdirSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { AttributeService } from "./service";
import { loadSpecPanel } from "./panel";

/**
 * #386: a shop variant's specs are its own values with the product's
 * filling every (attribute, qualifier, locale) it leaves unset, in the
 * product's family order. Runs the real service on the real migrations.
 */
const MIGRATIONS_DIR = new URL("../../../../../drizzle", import.meta.url)
  .pathname;

function d1Shim(db: Database.Database): D1Database {
  const run = (sql: string, params: unknown[]) => {
    const stmt = db.prepare(sql.replace(/\?\d+/g, "?"));
    if (stmt.reader) {
      return { results: stmt.all(...params), success: true, meta: {} };
    }
    const info = stmt.run(...params);
    return { results: [], success: true, meta: { changes: info.changes } };
  };
  const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatement =>
    ({
      bind: (...p: unknown[]) => makeStmt(sql, p),
      all: async () => run(sql, params),
      run: async () => run(sql, params),
      first: async (col?: string) => {
        const r = run(sql, params).results as Record<string, unknown>[];
        const row = r[0] ?? null;
        return col && row ? row[col] : row;
      },
      raw: async () =>
        (run(sql, params).results as Record<string, unknown>[]).map((r) =>
          Object.values(r),
        ),
    }) as unknown as D1PreparedStatement;
  return {
    prepare: (sql: string) => makeStmt(sql),
    batch: async (stmts: D1PreparedStatement[]) =>
      Promise.all(stmts.map((s) => s.run())),
  } as unknown as D1Database;
}

let service: AttributeService;
let sqlite: Database.Database;

beforeEach(async () => {
  sqlite = new Database(":memory:");
  for (const file of readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sql = readFileSync(`${MIGRATIONS_DIR}/${file}`, "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      if (stmt.trim()) sqlite.exec(stmt);
    }
  }
  sqlite.exec(`
    INSERT INTO shop_products (id, slug, status, created_at, updated_at) VALUES
      ('p1', 'pump', 'active', 'n', 'n');
    INSERT INTO shop_product_variants (id, product_id, status, title_cached, price_satang) VALUES
      ('v_plain', 'p1', 'active', '40', 100),
      ('v_big',   'p1', 'active', '60', 100);
  `);
  service = new AttributeService(d1Shim(sqlite), {
    supportedLocales: ["en", "th"],
    defaultLocale: "en",
  });
  await service.createAttribute({
    key: "speed",
    dataType: "measurement",
    measureFamily: "flow",
    labels: { en: { label: "Speed" }, th: { label: "ความเร็ว" } },
  });
  await service.createAttribute({ key: "weight", dataType: "number" });
  await service.createAttribute({ key: "finish", dataType: "text" });
  await service.createFamily({ key: "pump" });
  await service.addAttributeToFamily("pump", "weight", { sortOrder: 0 });
  await service.addAttributeToFamily("pump", "speed", {
    required: true,
    sortOrder: 1,
  });
  await service.addAttributeToFamily("pump", "finish", { sortOrder: 2 });

  // Product values: speed at 50 Hz and 60 Hz, weight, finish in en + th.
  await service.setValue(
    "shop_product",
    "p1",
    "speed",
    { kind: "measurement", value: 40, unit: "m3/h" },
    "50hz",
  );
  await service.setValue(
    "shop_product",
    "p1",
    "speed",
    { kind: "measurement", value: 48, unit: "m3/h" },
    "60hz",
  );
  await service.setValue("shop_product", "p1", "weight", {
    kind: "number",
    value: 20,
  });
  await service.setValue("shop_product", "p1", "finish", {
    kind: "text",
    value: "Grey",
    locale: "en",
  });
  await service.setValue("shop_product", "p1", "finish", {
    kind: "text",
    value: "สีเทา",
    locale: "th",
  });
});

type Row = {
  attributeKey: string;
  qualifier: string | null;
  locale: string | null;
  displayValue: unknown;
  inherited?: boolean;
};
const flat = (groups: { rows: Row[] }[]) =>
  groups
    .flatMap((g) => g.rows)
    .map(
      (r) =>
        `${r.attributeKey}${r.qualifier ? `@${r.qualifier}` : ""}${r.locale ? `[${r.locale}]` : ""}=${String(r.displayValue)}${r.inherited ? " (product)" : ""}`,
    );

describe("variant datasheet fallback", () => {
  it("a variant with no values reads exactly like its product, marked inherited", async () => {
    await service.assignFamily("shop_product", "p1", "pump");
    const product = await service.datasheetWithFamily("shop_product", "p1");
    const variant = await service.datasheetWithFamily(
      "shop_variant",
      "v_plain",
    );
    expect(variant.familyKey).toBe("pump");
    expect(flat(variant.groups)).toEqual(
      flat(product.groups).map((r) => `${r} (product)`),
    );
  });

  it("a variant value wins for its slot only; other qualifiers still fall back", async () => {
    await service.setValue(
      "shop_variant",
      "v_big",
      "speed",
      { kind: "measurement", value: 60, unit: "m3/h" },
      "50hz",
    );
    const { groups } = await service.datasheetWithFamily(
      "shop_variant",
      "v_big",
    );
    const rows = flat(groups);
    expect(rows).toContain("speed@50hz=60");
    expect(rows).toContain("speed@60hz=48 (product)");
    expect(rows).toContain("weight=20 (product)");
    expect(rows.filter((r) => r.startsWith("speed@50hz"))).toHaveLength(1);
  });

  it("removing the variant value goes back to the product's", async () => {
    await service.setValue("shop_variant", "v_big", "weight", {
      kind: "number",
      value: 25,
    });
    expect(
      flat((await service.datasheetWithFamily("shop_variant", "v_big")).groups),
    ).toContain("weight=25");
    await service.removeValue("shop_variant", "v_big", "weight");
    expect(
      flat((await service.datasheetWithFamily("shop_variant", "v_big")).groups),
    ).toContain("weight=20 (product)");
  });

  it("product datasheets are unchanged: no inherited flag", async () => {
    const { groups } = await service.datasheetWithFamily("shop_product", "p1");
    for (const r of groups.flatMap((g) => g.rows)) {
      expect(r).not.toHaveProperty("inherited");
    }
  });

  it("variants follow the product's family, then the store default", async () => {
    expect(await service.declaredFamilyFor("shop_variant", "v_plain")).toBe(
      null,
    );
    sqlite.exec(
      `INSERT INTO site_settings (key, value) VALUES ('shop.specFamilyKey', '"pump"')`,
    );
    expect(await service.declaredFamilyFor("shop_variant", "v_plain")).toBe(
      "pump",
    );
    await service.createFamily({ key: "other" });
    await service.assignFamily("shop_product", "p1", "other");
    expect(await service.declaredFamilyFor("shop_variant", "v_plain")).toBe(
      "other",
    );
  });

  it("compare() shows each variant's merged values", async () => {
    await service.setValue("shop_variant", "v_big", "weight", {
      kind: "number",
      value: 25,
    });
    const table = await service.compare("shop_variant", ["v_plain", "v_big"]);
    const weight = table.rows.find((r) => r.attributeKey === "weight");
    expect(weight?.values.map((v) => v?.displayValue)).toEqual([20, 25]);
  });
});

describe("variantDatasheets (storefront)", () => {
  it("narrows per-language text to the page locale and keys by variant", async () => {
    await service.assignFamily("shop_product", "p1", "pump");
    await service.setValue("shop_variant", "v_big", "finish", {
      kind: "text",
      value: "Blue",
      locale: "en",
    });
    const th = await service.variantDatasheets(
      "p1",
      ["v_plain", "v_big"],
      "th",
    );
    expect(flat(th.v_plain)).toEqual([
      "weight=20 (product)",
      "speed@50hz=40 (product)",
      "speed@60hz=48 (product)",
      "finish[th]=สีเทา (product)",
    ]);
    // v_big has an English finish only; Thai page still shows the product's Thai.
    expect(flat(th.v_big)).toContain("finish[th]=สีเทา (product)");
    const en = await service.variantDatasheets("p1", ["v_big"], "en");
    expect(flat(en.v_big)).toContain("finish[en]=Blue");
    expect(flat(en.v_big)).not.toContain("finish[en]=Grey (product)");
  });

  it("leaves out variants when nothing is stored anywhere", async () => {
    sqlite.exec(`DELETE FROM attribute_values`);
    expect(
      await service.variantDatasheets("p1", ["v_plain", "v_big"], "en"),
    ).toEqual({});
  });
});

describe("variant spec panel", () => {
  it("lists the product's values as inherited and counts them as filled", async () => {
    await service.assignFamily("shop_product", "p1", "pump");
    await service.setValue(
      "shop_variant",
      "v_big",
      "speed",
      { kind: "measurement", value: 60, unit: "m3/h" },
      "50hz",
    );
    const panel = await loadSpecPanel(service, {
      entityType: "shop_variant",
      entityId: "v_big",
      declaredFamilyKey: await service.declaredFamilyFor(
        "shop_variant",
        "v_big",
      ),
      locale: "en",
      inheritFrom: { entityType: "shop_product", entityId: "p1" },
    });
    expect(panel.familyKey).toBe("pump");
    expect(panel.inheritsFrom).toEqual({
      entityType: "shop_product",
      entityId: "p1",
    });
    const speed = panel.slots.find((s) => s.key === "speed")!;
    expect(speed.values.map((v) => v.qualifier)).toEqual(["50hz"]);
    expect(speed.inherited.map((v) => v.qualifier)).toEqual(["60hz"]);
    expect(panel.missingRequired).toEqual([]);
    expect(
      await service.ownValueCounts("shop_variant", ["v_big", "v_plain"]),
    ).toEqual(new Map([["v_big", 1]]));
  });
});
