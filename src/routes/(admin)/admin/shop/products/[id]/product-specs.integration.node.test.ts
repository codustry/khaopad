/**
 * #194: the spec panel on shop products. The product editor's three spec
 * actions write `shop_product` values and the product's own family, with
 * an audit row; authors are refused. Real migrations over SQLite.
 */
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { ShopService } from "$plugins/shop/service";
import { AttributeService } from "$lib/server/content/attributes/service";
import { actions } from "./+page.server";

let sqlite: Database.Database;
let d1: D1Database;
let productId: string;
let service: AttributeService;

const editor = { id: "u1", role: "editor", email: "e@example.com", name: "E" };

function event(fields: Record<string, string>, user: unknown = editor) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return {
    request: new Request("http://x/admin/shop/products/p?/setSpecValue", {
      method: "POST",
      body,
    }),
    locals: { user, content: {} },
    platform: { env: { DB: d1, SUPPORTED_LOCALES: "en,th" } },
    params: { id: productId },
  } as never;
}

beforeEach(async () => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  sqlite
    .prepare(
      `INSERT INTO users (id, name, email, email_verified, role, created_at, updated_at)
       VALUES ('u1', 'E', 'e@example.com', 1, 'editor', '2026-01-01', '2026-01-01')`,
    )
    .run();
  service = new AttributeService(d1, {
    supportedLocales: ["en", "th"],
    defaultLocale: "en",
  });
  await service.createAttribute({
    key: "ultimate_pressure",
    dataType: "measurement",
    measureFamily: "pressure",
  });
  await service.createFamily({ key: "vacuum_pump" });
  productId = await new ShopService(d1).createProduct({
    status: "active",
    localizations: { en: { title: "Pump" } },
    variants: [{ sku: "P1", priceSatang: 1000, optionValueIds: [] }],
  });
});

describe("product spec actions (#194)", () => {
  it("sets, then removes, a value on the product", async () => {
    const set = await actions.setSpecValue(
      event({ attributeKey: "ultimate_pressure", value: "0.5", unit: "mbar" }),
    );
    expect(set).toEqual({ specSuccess: expect.any(String) });
    const values = await service.listEntityValues("shop_product", productId);
    expect(values.map((v) => [v.attributeKey, v.displayValue, v.unit])).toEqual(
      [["ultimate_pressure", 0.5, "mbar"]],
    );
    const audit = sqlite
      .prepare("SELECT action, metadata FROM audit_log WHERE entity_id = ?")
      .get(productId) as { action: string; metadata: string };
    expect(audit.action).toBe("product.updated");
    expect(JSON.parse(audit.metadata)).toMatchObject({
      change: "specs",
      spec: "ultimate_pressure",
    });

    await actions.removeSpecValue(event({ attributeKey: "ultimate_pressure" }));
    expect(await service.listEntityValues("shop_product", productId)).toEqual(
      [],
    );
  });

  it("refuses a bad unit with the service's words", async () => {
    const res = (await actions.setSpecValue(
      event({ attributeKey: "ultimate_pressure", value: "1", unit: "kg" }),
    )) as { status: number; data: { specError: string } };
    expect(res.status).toBe(400);
    expect(res.data.specError).toMatch(/kg/);
  });

  it("sets and drops the product's own family", async () => {
    await actions.setSpecFamily(event({ familyKey: "vacuum_pump" }));
    expect(
      (await service.resolveEntityFamily("shop_product", productId)).source,
    ).toBe("entity");
    await actions.setSpecFamily(event({ familyKey: "" }));
    expect(
      (await service.resolveEntityFamily("shop_product", productId)).familyKey,
    ).toBeNull();
  });

  it("refuses authors", async () => {
    const res = (await actions.setSpecValue(
      event(
        { attributeKey: "ultimate_pressure", value: "1", unit: "mbar" },
        { ...editor, role: "author" },
      ),
    )) as { status: number };
    expect(res.status).toBe(403);
  });
});
