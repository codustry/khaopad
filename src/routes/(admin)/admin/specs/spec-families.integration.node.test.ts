import { beforeEach, describe, expect, it } from "vitest";
import type Database from "better-sqlite3";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { AttributeService } from "$lib/server/content/attributes";
import { createRegistryQuery } from "$lib/server/content/registry";

/**
 * #194 route actions against real SQLite with every migration replayed:
 *
 *  - /admin/specs: delete refused with a count, rename, reorder, remove
 *  - /admin/content/[collection]: declare the collection's family
 *  - /admin/content/[collection]/[id]: per-entry override + the scoped
 *    spec panel (empty declared attributes listed, family order)
 */
const specs = await import("./+page.server");
const collectionPage = await import("../content/[collection]/+page.server");
const entryPage = await import("../content/[collection]/[id]/+page.server");

let db: Database.Database;
let d1: D1Database;
let service: AttributeService;
let entryId: string;

const ADMIN = {
  id: "u1",
  role: "admin",
  name: "แอดมิน",
  email: "a@example.com",
};
const EDITOR = { ...ADMIN, id: "u2", role: "editor" };

function event(
  form: Record<string, string>,
  opts: { user?: object; params?: Record<string, string> } = {},
) {
  const body = new FormData();
  for (const [k, v] of Object.entries(form)) body.set(k, v);
  return {
    request: new Request("http://localhost/admin", { method: "POST", body }),
    locals: { user: opts.user ?? ADMIN },
    platform: { env: { DB: d1 } },
    params: opts.params ?? {},
    url: new URL("http://localhost/admin"),
  } as never;
}

const status = (r: unknown) => (r as { status?: number }).status;
const data = (r: unknown) =>
  ((r as { data?: Record<string, unknown> }).data ?? r) as Record<
    string,
    unknown
  >;

beforeEach(async () => {
  db = migratedDatabase();
  d1 = d1Shim(db);
  db.prepare(
    "INSERT INTO users (id, name, email, email_verified, role, created_at, updated_at) VALUES ('u1','a','a@example.com',1,'admin','2026-01-01','2026-01-01')",
  ).run();
  service = new AttributeService(d1, {
    supportedLocales: ["en", "th"],
    defaultLocale: "en",
  });
  await service.createAttribute({
    key: "ultimate_pressure",
    dataType: "measurement",
    measureFamily: "pressure",
  });
  await service.createAttribute({
    key: "flow_rate",
    dataType: "measurement",
    measureFamily: "flow",
  });
  await service.createAttribute({
    key: "nominal_speed_50hz",
    dataType: "number",
  });
  await service.createFamily({ key: "vacuum_pump" });
  await service.createFamily({ key: "blower" });
  await service.addAttributeToFamily("vacuum_pump", "flow_rate");
  await service.addAttributeToFamily("vacuum_pump", "ultimate_pressure", {
    required: true,
  });
  await service.addAttributeToFamily("blower", "flow_rate");

  const registry = createRegistryQuery({ DB: d1 } as never);
  await registry.service.createCollection({ apiId: "product" });
  await registry.service.addField("product", { apiId: "name", type: "text" });
  const saved = await registry.service.upsertEntry("product", {
    slug: "drv-40",
    data: { name: "DRV 40" },
  });
  entryId = saved.id;
});

describe("/admin/specs actions", () => {
  it("refuses to delete an attribute with stored values, with the count and where they are", async () => {
    await service.setValue("entry", entryId, "nominal_speed_50hz", {
      kind: "number",
      value: 1450,
    });
    const r = await specs.actions.deleteAttribute(
      event({ key: "nominal_speed_50hz", confirm: "nominal_speed_50hz" }),
    );
    expect(status(r)).toBe(409);
    const d = data(r);
    expect(String(d.error)).toContain("1");
    expect(d.blockedKey).toBe("nominal_speed_50hz");
    expect(d.blockedAt).toEqual([
      {
        label: "product / drv-40",
        kind: "entry",
        collection: "product",
        id: entryId,
      },
    ]);
    expect(
      await service.getAttributeByKey("nominal_speed_50hz"),
    ).not.toBeNull();
  });

  it("renames an attribute, and the load shows the key-hygiene hint before", async () => {
    const before = (await specs.load(event({}) as never)) as {
      attributes: { key: string; keyHint: { suggestedKey: string } | null }[];
    };
    expect(
      before.attributes.find((a) => a.key === "nominal_speed_50hz")?.keyHint
        ?.suggestedKey,
    ).toBe("nominal_speed");
    const r = await specs.actions.renameAttribute(
      event({ key: "nominal_speed_50hz", newKey: "nominal_speed" }),
    );
    expect(data(r).success).toBe(true);
    expect(await service.getAttributeByKey("nominal_speed")).not.toBeNull();
  });

  it("rejects a rename to a taken or malformed key", async () => {
    const taken = await specs.actions.renameAttribute(
      event({ key: "flow_rate", newKey: "ultimate_pressure" }),
    );
    expect(status(taken)).toBe(400);
    const bad = await specs.actions.renameAttribute(
      event({ key: "flow_rate", newKey: "Flow-Rate" }),
    );
    expect(status(bad)).toBe(400);
    expect(await service.getAttributeByKey("flow_rate")).not.toBeNull();
  });

  it("is admin-only", async () => {
    const r = await specs.actions.renameAttribute(
      event({ key: "flow_rate", newKey: "speed" }, { user: EDITOR }),
    );
    expect(status(r)).toBe(403);
  });

  it("moves an attribute within a family and removes one", async () => {
    const order = async () =>
      (await service.familyAttributeList("vacuum_pump")).map(
        (r) => r.attribute.key,
      );
    expect(await order()).toEqual(["flow_rate", "ultimate_pressure"]);
    await specs.actions.moveInFamily(
      event({
        familyKey: "vacuum_pump",
        attributeKey: "ultimate_pressure",
        direction: "up",
      }),
    );
    expect(await order()).toEqual(["ultimate_pressure", "flow_rate"]);
    await specs.actions.removeFromFamily(
      event({ familyKey: "vacuum_pump", attributeKey: "flow_rate" }),
    );
    expect(await order()).toEqual(["ultimate_pressure"]);
  });
});

describe("collection family + entry panel", () => {
  const loadEntry = async () =>
    (await entryPage.load(
      event({}, { params: { collection: "product", id: entryId } }) as never,
    )) as {
      spec: import("$lib/server/content/attributes/panel").SpecPanelData;
    };

  it("declares a family on the collection; the entry lists its empty declared attributes", async () => {
    const r = await collectionPage.actions.setSpecFamily(
      event(
        { familyKey: "vacuum_pump" },
        { params: { collection: "product" } },
      ),
    );
    expect(data(r).success).toBe(true);
    const { spec } = await loadEntry();
    expect(spec.familyKey).toBe("vacuum_pump");
    expect(spec.source).toBe("declared");
    expect(spec.slots.map((s) => [s.key, s.required, s.values.length])).toEqual(
      [
        ["flow_rate", false, 0],
        ["ultimate_pressure", true, 0],
      ],
    );
    expect(spec.missingRequired).toEqual(["ultimate_pressure"]);
  });

  it("refuses an unknown family and lets editors not change it", async () => {
    const bad = await collectionPage.actions.setSpecFamily(
      event({ familyKey: "nope" }, { params: { collection: "product" } }),
    );
    expect(status(bad)).toBe(400);
    const editor = await collectionPage.actions.setSpecFamily(
      event(
        { familyKey: "blower" },
        { params: { collection: "product" }, user: EDITOR },
      ),
    );
    expect(status(editor)).toBe(403);
  });

  it("per-entry override writes entity_families and rescopes the panel; empty clears it", async () => {
    await collectionPage.actions.setSpecFamily(
      event(
        { familyKey: "vacuum_pump" },
        { params: { collection: "product" } },
      ),
    );
    await service.setValue("entry", entryId, "ultimate_pressure", {
      kind: "measurement",
      value: 0.5,
      unit: "mbar",
    });
    await entryPage.actions.setSpecFamily(
      event(
        { familyKey: "blower" },
        { params: { collection: "product", id: entryId } },
      ),
    );
    expect(
      db.prepare("SELECT count(*) AS n FROM entity_families").get(),
    ).toEqual({ n: 1 });
    let { spec } = await loadEntry();
    expect(spec.source).toBe("entity");
    expect(spec.slots.map((s) => s.key)).toEqual(["flow_rate"]);
    // The value outside the family is still shown, never hidden.
    expect(spec.otherValues.map((g) => g.key)).toEqual(["ultimate_pressure"]);

    await entryPage.actions.setSpecFamily(
      event(
        { familyKey: "" },
        { params: { collection: "product", id: entryId } },
      ),
    );
    ({ spec } = await loadEntry());
    expect(spec.source).toBe("declared");
    expect(
      spec.slots.find((s) => s.key === "ultimate_pressure")?.values[0]?.unit,
    ).toBe("mbar");
  });

  it("setSpecValue stores a measurement in the standard unit and shows it as authored", async () => {
    await entryPage.actions.setSpecValue(
      event(
        { attributeKey: "ultimate_pressure", value: "0.5", unit: "mbar" },
        { params: { collection: "product", id: entryId } },
      ),
    );
    const row = db
      .prepare(
        "SELECT value_number_min AS v, value_unit AS u FROM attribute_values",
      )
      .get() as { v: number; u: string };
    expect(row).toEqual({ v: 50, u: "mbar" });
    const sheet = await service.datasheet("entry", entryId);
    expect(sheet[0].rows[0]).toMatchObject({
      displayValue: 0.5,
      unit: "mbar",
      standardValue: 50,
    });
  });
});

describe("C1: collection named like an existing table", () => {
  it("warns (does not block) when the apiId matches a table", async () => {
    db.exec("CREATE TABLE product_series (id TEXT PRIMARY KEY)");
    const contentPage = await import("../content/+page.server");
    const r = await contentPage.actions.createCollection(
      event({ apiId: "product_series", kind: "collection" }),
    );
    expect(data(r).success).toBe(true);
    expect(String(data(r).warning)).toContain("product_series");
    const clean = await contentPage.actions.createCollection(
      event({ apiId: "brochure", kind: "collection" }),
    );
    expect(data(clean).warning).toBeUndefined();
  });
});
