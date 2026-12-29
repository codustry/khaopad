import { beforeEach, describe, expect, it } from "vitest";
import type Database from "better-sqlite3";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { AttributeService, AttributeError } from "./service";
import { qualifierSuffix } from "./key-hygiene";

/**
 * #194 — binding families to entities, delete safety and rename,
 * against real SQLite with every migration replayed.
 */
let db: Database.Database;
let service: AttributeService;

beforeEach(async () => {
  db = migratedDatabase();
  service = new AttributeService(d1Shim(db), {
    supportedLocales: ["en", "th"],
    defaultLocale: "en",
  });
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
  await service.createAttribute({ key: "colour", dataType: "text" });
  await service.createFamily({ key: "vacuum_pump" });
  await service.createFamily({ key: "blower" });
  await service.addAttributeToFamily("vacuum_pump", "ultimate_pressure", {
    required: true,
    sortOrder: 0,
  });
  await service.addAttributeToFamily("vacuum_pump", "flow_rate", {
    sortOrder: 0,
  });
  await service.addAttributeToFamily("blower", "flow_rate");
});

describe("migration 0075_collection_attribute_family", () => {
  it("adds a nullable collections.attribute_family_key", () => {
    const cols = db.prepare("PRAGMA table_info(collections)").all() as {
      name: string;
      notnull: number;
    }[];
    const col = cols.find((c) => c.name === "attribute_family_key");
    expect(col).toBeDefined();
    expect(col!.notnull).toBe(0);
  });
});

describe("resolveEntityFamily", () => {
  it("is none when nothing is declared or assigned", async () => {
    expect(await service.resolveEntityFamily("entry", "e1")).toEqual({
      familyKey: null,
      source: null,
      overrideKey: null,
    });
  });

  it("falls back to the collection's declared family", async () => {
    expect(
      await service.resolveEntityFamily("entry", "e1", "vacuum_pump"),
    ).toEqual({
      familyKey: "vacuum_pump",
      source: "declared",
      overrideKey: null,
    });
  });

  it("ignores a declared key whose family no longer exists", async () => {
    const r = await service.resolveEntityFamily("entry", "e1", "gone");
    expect(r.familyKey).toBeNull();
  });

  it("prefers the entity's own override, and assignFamily writes entity_families", async () => {
    await service.assignFamily("entry", "e1", "blower");
    const rows = db.prepare("SELECT * FROM entity_families").all();
    expect(rows).toHaveLength(1);
    expect(
      await service.resolveEntityFamily("entry", "e1", "vacuum_pump"),
    ).toEqual({ familyKey: "blower", source: "entity", overrideKey: "blower" });
    // Other entities still inherit.
    expect(
      (await service.resolveEntityFamily("entry", "e2", "vacuum_pump"))
        .familyKey,
    ).toBe("vacuum_pump");
  });

  it("unassignFamily makes the entity inherit again", async () => {
    await service.assignFamily("entry", "e1", "blower");
    await service.unassignFamily("entry", "e1");
    expect(
      (await service.resolveEntityFamily("entry", "e1", "vacuum_pump")).source,
    ).toBe("declared");
  });

  it("keeps entity types apart (entity_type is free text)", async () => {
    await service.assignFamily("shop_product", "e1", "blower");
    expect((await service.resolveEntityFamily("entry", "e1")).familyKey).toBe(
      null,
    );
  });
});

describe("family order", () => {
  const order = async (f: string) =>
    (await service.familyAttributeList(f)).map((r) => r.attribute.key);

  it("moves an attribute up and renumbers the family", async () => {
    // Tied sortOrder 0 → alphabetical: flow_rate, ultimate_pressure.
    expect(await order("vacuum_pump")).toEqual([
      "flow_rate",
      "ultimate_pressure",
    ]);
    await service.moveFamilyAttribute("vacuum_pump", "ultimate_pressure", "up");
    expect(await order("vacuum_pump")).toEqual([
      "ultimate_pressure",
      "flow_rate",
    ]);
    const sorts = (await service.familyAttributeList("vacuum_pump")).map(
      (r) => r.sortOrder,
    );
    expect(sorts).toEqual([10, 20]);
  });

  it("is a no-op past either end", async () => {
    await service.moveFamilyAttribute("vacuum_pump", "flow_rate", "up");
    expect(await order("vacuum_pump")).toEqual([
      "flow_rate",
      "ultimate_pressure",
    ]);
  });

  it("removeAttributeFromFamily keeps stored values", async () => {
    await service.setValue("entry", "e1", "flow_rate", {
      kind: "measurement",
      value: 100,
      unit: "m3/h",
    });
    await service.removeAttributeFromFamily("vacuum_pump", "flow_rate");
    expect(await order("vacuum_pump")).toEqual(["ultimate_pressure"]);
    expect(await service.listEntityValues("entry", "e1")).toHaveLength(1);
  });
});

describe("deleteAttribute (#194: refuses while values exist)", () => {
  it("refuses with the value count, and keeps the values", async () => {
    await service.setValue("entry", "e1", "colour", {
      kind: "text",
      value: "red",
    });
    await service.setValue("entry", "e2", "colour", {
      kind: "text",
      value: "blue",
    });
    await service.setValue("entry", "e2", "colour", {
      kind: "text",
      value: "แดง",
      locale: "th",
    });

    const err = await service.deleteAttribute("colour").catch((e) => e);
    expect(err).toBeInstanceOf(AttributeError);
    expect(err.code).toBe("HAS_VALUES");
    expect(err.usage).toEqual({ values: 3, entities: 2 });
    expect(err.message).toContain("3 stored value(s) on 2 item(s)");
    expect(await service.getAttributeByKey("colour")).not.toBeNull();
    expect(await service.attributeUsage("colour")).toEqual({
      values: 3,
      entities: 2,
    });
    expect(await service.entitiesWithValues("colour")).toEqual([
      { entityType: "entry", entityId: "e1" },
      { entityType: "entry", entityId: "e2" },
    ]);
  });

  it("deletes once the values are cleared", async () => {
    await service.setValue("entry", "e1", "colour", {
      kind: "text",
      value: "red",
    });
    await service.removeValue("entry", "e1", "colour");
    await service.deleteAttribute("colour");
    expect(await service.getAttributeByKey("colour")).toBeNull();
  });

  it("still refuses while a family declares it (checked first)", async () => {
    const err = await service.deleteAttribute("flow_rate").catch((e) => e);
    expect(err.code).toBe("IN_USE");
  });

  it("usageByAttribute counts per key", async () => {
    await service.setValue("entry", "e1", "colour", {
      kind: "text",
      value: "red",
    });
    const usage = await service.usageByAttribute();
    expect(usage.get("colour")).toBe(1);
    expect(usage.get("flow_rate")).toBeUndefined();
  });
});

describe("renameAttribute", () => {
  it("renames in place; values and family membership follow the id", async () => {
    await service.setValue("entry", "e1", "flow_rate", {
      kind: "measurement",
      value: 5,
      unit: "m3/h",
    });
    await service.renameAttribute("flow_rate", "pumping_speed");
    expect(await service.getAttributeByKey("flow_rate")).toBeNull();
    const values = await service.listEntityValues("entry", "e1");
    expect(values.map((v) => v.attributeKey)).toEqual(["pumping_speed"]);
    expect(
      (await service.familyAttributeList("blower")).map((r) => r.attribute.key),
    ).toEqual(["pumping_speed"]);
  });

  it("rejects a bad key format", async () => {
    const err = await service
      .renameAttribute("flow_rate", "Flow Rate")
      .catch((e) => e);
    expect(err.code).toBe("INVALID_KEY");
  });

  it("rejects a key that is already taken", async () => {
    const err = await service
      .renameAttribute("flow_rate", "colour")
      .catch((e) => e);
    expect(err.code).toBe("DUPLICATE_KEY");
  });

  it("rejects an unknown source key", async () => {
    const err = await service.renameAttribute("nope", "fine").catch((e) => e);
    expect(err.code).toBe("UNKNOWN_ATTRIBUTE");
  });
});

describe("attributeLabels", () => {
  it("returns per-locale labels keyed by attribute key", async () => {
    const th = await service.attributeLabels("th");
    expect(th.get("ultimate_pressure")).toBe("แรงดันต่ำสุด");
    expect(th.has("flow_rate")).toBe(false);
  });
});

describe("qualifierSuffix (key-hygiene hint)", () => {
  it("flags frequency and voltage suffixes", () => {
    expect(qualifierSuffix("nominal_speed_50_60_hz")).toEqual({
      suffix: "50_60_hz",
      suggestedKey: "nominal_speed",
    });
    expect(qualifierSuffix("nominal_speed_50hz")?.suggestedKey).toBe(
      "nominal_speed",
    );
    expect(qualifierSuffix("power_230v")?.suggestedKey).toBe("power");
  });

  it("flags a declared qualifier, with or without an inner underscore", () => {
    expect(qualifierSuffix("noise_level_eco", ["eco"])?.suggestedKey).toBe(
      "noise_level",
    );
    expect(qualifierSuffix("speed_50_hz", ["50hz"])?.suffix).toBe("50_hz");
  });

  it("leaves ordinary keys alone", () => {
    expect(qualifierSuffix("flow_rate")).toBeNull();
    expect(qualifierSuffix("ultimate_pressure")).toBeNull();
    expect(qualifierSuffix("model_v2")).toBeNull();
  });
});
