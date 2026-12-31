/**
 * #194 leftovers: spec values on shop products — bulk CSV import
 * (preview is read-only, apply writes), the store default family, and
 * family-ordered datasheet()/compare(). Real migrations over SQLite.
 */
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { ShopService } from "$plugins/shop/service";
import {
  AttributeService,
  readShopSpecFamily,
  saveShopSpecFamily,
} from "$lib/server/content/attributes/service";
import { loadSpecPanel } from "$lib/server/content/attributes/panel";
import {
  applySpecImport,
  exportSpecValuesCsv,
  inputForRow,
  parseNumberCell,
  parseSpecCsv,
  planSpecImport,
  publicSpecPlan,
  SPEC_IMPORT_MAX_ROWS,
} from "./spec-csv";

let sqlite: Database.Database;
let d1: D1Database;
let service: AttributeService;
let pumpId: string;
let blowerId: string;

const countValues = () =>
  (
    sqlite.prepare("SELECT count(*) AS n FROM attribute_values").get() as {
      n: number;
    }
  ).n;

beforeEach(async () => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  service = new AttributeService(d1, {
    supportedLocales: ["en", "th"],
    defaultLocale: "en",
  });
  sqlite
    .prepare(
      `INSERT INTO users (id, name, email, email_verified, role, created_at, updated_at)
       VALUES ('u1', 'Admin', 'a@example.com', 1, 'admin', '2026-01-01', '2026-01-01')`,
    )
    .run();
  await service.createAttribute({
    key: "ultimate_pressure",
    dataType: "measurement",
    measureFamily: "pressure",
    labels: { en: { label: "Ultimate pressure" }, th: { label: "แรงดันต่ำสุด" } },
  });
  await service.createAttribute({
    key: "flow_rate",
    dataType: "measurement",
    measureFamily: "flow",
  });
  await service.createAttribute({ key: "oil_free", dataType: "boolean" });
  await service.createAttribute({
    key: "voltage",
    dataType: "select",
    options: ["v230", "v400"],
  });
  await service.createAttribute({ key: "note", dataType: "text" });
  await service.createFamily({ key: "vacuum_pump" });
  await service.createFamily({ key: "blower" });
  // Family order is the opposite of key order, so ordering is visible.
  await service.addAttributeToFamily("vacuum_pump", "ultimate_pressure", {
    sortOrder: 10,
  });
  await service.addAttributeToFamily("vacuum_pump", "flow_rate", {
    sortOrder: 20,
  });
  await service.addAttributeToFamily("vacuum_pump", "oil_free", {
    sortOrder: 30,
  });

  const shop = new ShopService(d1);
  pumpId = await shop.createProduct({
    status: "active",
    slug: "drv40",
    localizations: { en: { title: "DRV 40" }, th: { title: "ปั๊ม DRV 40" } },
    variants: [{ sku: "DRV40-230", priceSatang: 100000, optionValueIds: [] }],
  });
  blowerId = await shop.createProduct({
    status: "active",
    slug: "blower-x",
    localizations: { en: { title: "Blower X" } },
    variants: [{ sku: "BLX-1", priceSatang: 50000, optionValueIds: [] }],
  });
});

describe("parseSpecCsv", () => {
  it("reads our columns and aliases, past a BOM", () => {
    const r = parseSpecCsv(
      "\uFEFFHandle,Attribute,Value,Unit\nDRV40,ultimate_pressure,0.5,mbar\n",
    );
    expect(r.ok && r.rows[0]).toMatchObject({
      line: 2,
      slug: "drv40",
      attribute: "ultimate_pressure",
      value: "0.5",
      unit: "mbar",
    });
  });

  it("refuses files it can't match or that are too big", () => {
    expect(parseSpecCsv("")).toEqual({ ok: false, error: "empty" });
    expect(parseSpecCsv("attribute,value\nx,1")).toEqual({
      ok: false,
      error: "no_match_column",
    });
    expect(parseSpecCsv("sku,value\nA,1")).toEqual({
      ok: false,
      error: "no_attribute_column",
    });
    const many =
      "sku,attribute,value\n" +
      Array.from({ length: SPEC_IMPORT_MAX_ROWS + 1 }, () => "A,x,1").join(
        "\n",
      );
    expect(parseSpecCsv(many)).toEqual({ ok: false, error: "too_many_rows" });
  });
});

describe("cell parsing", () => {
  it("reads numbers, ranges, units in the value cell, Thai yes/no", async () => {
    expect(parseNumberCell("1,234.5")).toBe(1234.5);
    expect(parseNumberCell("abc")).toBeNaN();
    const pressure = (await service.getAttributeByKey("ultimate_pressure"))!;
    expect(
      inputForRow(pressure, {
        value: "0.5 mbar",
        max: "",
        unit: "",
        locale: "",
      }),
    ).toEqual({
      kind: "measurement",
      value: 0.5,
      unit: "mbar",
      max: undefined,
    });
    expect(
      inputForRow(pressure, {
        value: "22–25",
        max: "",
        unit: "mbar",
        locale: "",
      }),
    ).toEqual({ kind: "measurement", value: 22, unit: "mbar", max: 25 });
    const oil = (await service.getAttributeByKey("oil_free"))!;
    expect(
      inputForRow(oil, { value: "ใช่", max: "", unit: "", locale: "" }),
    ).toEqual({ kind: "boolean", value: true });
    expect(() =>
      inputForRow(oil, { value: "maybe", max: "", unit: "", locale: "" }),
    ).toThrow(/yes or no/);
  });
});

const CSV = [
  "sku,slug,family,attribute,value,max,unit,qualifier,locale",
  ",drv40,vacuum_pump,ultimate_pressure,0.5,,mbar,,",
  "DRV40-230,,,flow_rate,40,,m3/h,50hz,",
  "DRV40-230,,,flow_rate,48,,m3/h,60hz,",
  ",drv40,,oil_free,yes,,,,",
  ",drv40,,note,ปั๊มสุญญากาศ,,,,th",
  "BLX-1,,,voltage,v230,,,,",
  "BLX-1,drv40,,voltage,v230,,,,",
  "NOPE,,,voltage,v230,,,,",
  "BLX-1,,,unknown_key,1,,,,",
  "BLX-1,,,flow_rate,12,,furlongs,,",
  "BLX-1,,,oil_free,,,,,",
  "BLX-1,,warp_drive,,,,,,",
  ",drv40,,oil_free,no,,,,",
].join("\n");

describe("planSpecImport", () => {
  it("plans every row without writing anything", async () => {
    const parsed = parseSpecCsv(CSV);
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = await planSpecImport(d1, service, parsed.rows, "th");
    expect(countValues()).toBe(0);
    expect(
      sqlite.prepare("SELECT count(*) AS n FROM entity_families").get(),
    ).toEqual({ n: 0 });

    const byLine = Object.fromEntries(plan.rows.map((r) => [r.line, r]));
    expect(byLine[2]).toMatchObject({
      kind: "create",
      productTitle: "ปั๊ม DRV 40",
      attributeLabel: "แรงดันต่ำสุด",
      to: "0.5 mbar",
      family: { from: null, to: "vacuum_pump" },
    });
    expect(byLine[3]).toMatchObject({ kind: "create", qualifier: "50hz" });
    expect(byLine[6]).toMatchObject({ kind: "create", locale: "th" });
    expect(byLine[7]).toMatchObject({ kind: "create", ref: "BLX-1" });
    expect(byLine[8].error).toBe("key_conflict");
    expect(byLine[9].error).toBe("product_not_found");
    expect(byLine[10].error).toBe("unknown_attribute");
    expect(byLine[11]).toMatchObject({ error: "bad_value" });
    expect(byLine[11].message).toMatch(/furlongs/);
    expect(byLine[12]).toMatchObject({ kind: "unchanged", to: null });
    expect(byLine[13].error).toBe("unknown_family");
    expect(byLine[14].error).toBe("duplicate");
    expect(plan.counts).toEqual({
      create: 6,
      update: 0,
      unchanged: 1,
      error: 6,
    });
    // The page never sees ids or typed inputs.
    expect(JSON.stringify(publicSpecPlan(plan))).not.toContain(pumpId);
  });
});

describe("applySpecImport", () => {
  async function importCsv(text: string) {
    const parsed = parseSpecCsv(text);
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = await planSpecImport(d1, service, parsed.rows);
    return { plan, result: await applySpecImport(d1, service, plan, "u1") };
  }

  it("writes values and the family, then a re-import is unchanged", async () => {
    const { result } = await importCsv(CSV);
    expect(result).toEqual({ values: 6, families: 1, products: 2, failed: [] });
    expect(countValues()).toBe(6);
    expect(
      (await service.resolveEntityFamily("shop_product", pumpId)).familyKey,
    ).toBe("vacuum_pump");
    const audits = sqlite
      .prepare(
        "SELECT entity_id AS id, metadata FROM audit_log WHERE action = 'product.updated' ORDER BY entity_id",
      )
      .all() as Array<{ id: string; metadata: string }>;
    expect(audits).toHaveLength(2);
    expect(
      JSON.parse(audits.find((a) => a.id === pumpId)!.metadata),
    ).toMatchObject({
      change: "specs",
      via: "csv_import",
      values: 5,
      specFamily: "vacuum_pump",
    });

    const again = await importCsv(CSV);
    expect(again.plan.counts.create + again.plan.counts.update).toBe(0);
    expect(again.result.values).toBe(0);
  });

  it("updates a changed value in place", async () => {
    await importCsv(CSV);
    const { plan } = await importCsv(
      "slug,attribute,value,unit\ndrv40,ultimate_pressure,0.05,mbar\n",
    );
    expect(plan.rows[0]).toMatchObject({
      kind: "update",
      from: "0.5 mbar",
      to: "0.05 mbar",
    });
    const sheet = await service.listEntityValues("shop_product", pumpId);
    expect(
      sheet.find((v) => v.attributeKey === "ultimate_pressure")?.displayValue,
    ).toBe(0.05);
    expect(countValues()).toBe(6);
  });

  it("exports in the import's columns and round-trips unchanged", async () => {
    await importCsv(CSV);
    const csv = await exportSpecValuesCsv(d1, service);
    expect(csv.split("\r\n")[0]).toBe(
      "\uFEFFsku,slug,family,attribute,value,max,unit,qualifier,locale",
    );
    expect(csv).toContain(
      "DRV40-230,drv40,vacuum_pump,flow_rate,40,,m3/h,50hz,",
    );
    const parsed = parseSpecCsv(csv);
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = await planSpecImport(d1, service, parsed.rows);
    expect(plan.counts).toEqual({
      create: 0,
      update: 0,
      unchanged: 6,
      error: 0,
    });
  });
});

describe("store default family and family order", () => {
  it("shop products inherit the store default; the panel says so", async () => {
    expect(await readShopSpecFamily(d1)).toBeNull();
    await saveShopSpecFamily(d1, "vacuum_pump");
    expect(await service.declaredFamilyFor("shop_product", blowerId)).toBe(
      "vacuum_pump",
    );
    const panel = await loadSpecPanel(service, {
      entityType: "shop_product",
      entityId: blowerId,
      declaredFamilyKey: await readShopSpecFamily(d1),
      locale: "en",
    });
    expect(panel.source).toBe("declared");
    expect(panel.slots.map((s) => s.key)).toEqual([
      "ultimate_pressure",
      "flow_rate",
      "oil_free",
    ]);
    await saveShopSpecFamily(d1, null);
    expect(await readShopSpecFamily(d1)).toBeNull();
  });

  it("orders datasheet() and compare() by the shared family", async () => {
    await saveShopSpecFamily(d1, "vacuum_pump");
    for (const id of [pumpId, blowerId]) {
      await service.setValue("shop_product", id, "oil_free", {
        kind: "boolean",
        value: true,
      });
      await service.setValue("shop_product", id, "flow_rate", {
        kind: "measurement",
        value: 40,
        unit: "m3/h",
      });
      await service.setValue("shop_product", id, "ultimate_pressure", {
        kind: "measurement",
        value: 0.5,
        unit: "mbar",
      });
    }
    const sheet = await service.datasheetWithFamily("shop_product", pumpId);
    expect(sheet.familyKey).toBe("vacuum_pump");
    expect(
      sheet.groups.flatMap((g) => g.rows.map((r) => r.attributeKey)),
    ).toEqual(["ultimate_pressure", "flow_rate", "oil_free"]);
    const cmp = await service.compare("shop_product", [pumpId, blowerId]);
    expect(cmp.familyKey).toBe("vacuum_pump");
    expect(cmp.rows.map((r) => r.attributeKey)).toEqual([
      "ultimate_pressure",
      "flow_rate",
      "oil_free",
    ]);

    // Different families: back to definition order, no family reported.
    await service.assignFamily("shop_product", blowerId, "blower");
    const mixed = await service.compare("shop_product", [pumpId, blowerId]);
    expect(mixed.familyKey).toBeNull();
    expect(mixed.rows).toHaveLength(3);
  });
});
