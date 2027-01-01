import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import type { ContentProvider } from "$lib/server/content/types";
import {
  createLocation,
  fulfilmentLocationId,
  listLocations,
  parseLocationInput,
  updateLocation,
} from "./locations";
import { commitVariantSale, releaseVariant, reserveVariant } from "./inventory";
import { ledgerMismatches } from "./inventory-movements";
import {
  adjustStock,
  loadInventoryRows,
  parseStockCsv,
  planStockImport,
  type AdjustDeps,
} from "$lib/server/shop/inventory-admin";
import {
  listLocationSummaries,
  makeDefaultLocation,
  removeLocation,
  saveLocation,
} from "$lib/server/shop/locations-admin";
import {
  createLocationViaApi,
  deleteLocationViaApi,
  listLocationsViaApi,
  updateLocationViaApi,
} from "$lib/server/admin-api/locations";
import { AdminApiError } from "$lib/server/admin-api/errors";
import { setOnHand } from "$lib/server/admin-api/catalog";
import { CartService } from "./cart-service";
import { OrderService } from "./order-service";

/**
 * #368 part 3: stock locations against real SQLite and the real
 * migrations. The default location is where checkout reserves; a hold
 * remembers its location; every write is audited and refused while
 * Tonbab owns stock.
 */

const NOW = "2026-12-01T10:00:00.000Z";
let sqlite: Database.Database;
let d1: D1Database;
let deps: AdjustDeps;
const admin = {
  d1: null as unknown as D1Database,
  actorId: "user-1",
  via: "admin",
};

function seed(id: string, onHand: number, location = "default") {
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO shop_products (id, slug, status, created_at, updated_at) VALUES (?, ?, 'active', ?, ?)`,
    )
    .run(`p-${id}`, `p-${id}`, NOW, NOW);
  sqlite
    .prepare(
      `INSERT INTO shop_product_variants (id, product_id, sku, status, title_cached, price_satang)
       VALUES (?, ?, ?, 'active', ?, 1000)`,
    )
    .run(id, `p-${id}`, `SKU-${id.toUpperCase()}`, `V ${id}`);
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_items (id, variant_id, tracked) VALUES (?, ?, 1)`,
    )
    .run(`i-${id}`, id);
  sqlite
    .prepare(
      `INSERT INTO shop_inventory_levels (item_id, location_id, on_hand, reserved) VALUES (?, ?, ?, 0)`,
    )
    .run(`i-${id}`, location, onHand);
  if (onHand) {
    sqlite
      .prepare(
        `INSERT INTO shop_inventory_movements (id, variant_id, location_id, delta, reason, created_at)
         VALUES (?, ?, ?, ?, 'count', ?)`,
      )
      .run(`open-${id}-${location}`, id, location, onHand, NOW);
  }
}

const level = (variant: string, location: string) =>
  sqlite
    .prepare(
      `SELECT l.on_hand AS onHand, l.reserved FROM shop_inventory_levels l
       JOIN shop_inventory_items i ON i.id = l.item_id
       WHERE i.variant_id = ? AND l.location_id = ?`,
    )
    .get(variant, location) as { onHand: number; reserved: number } | undefined;

const audits = (prefix: string) =>
  sqlite
    .prepare(
      `SELECT action, entity_id AS entityId, metadata FROM audit_log WHERE action LIKE ? ORDER BY rowid`,
    )
    .all(`${prefix}%`) as Array<{
    action: string;
    entityId: string;
    metadata: string;
  }>;

async function warehouse(
  name = "Warehouse",
  extra: Record<string, unknown> = {},
) {
  const parsed = parseLocationInput({ name, ...extra });
  if (!parsed.ok) throw new Error(parsed.error);
  const res = await createLocation(d1, parsed.input);
  if (!res.ok) throw new Error(res.error);
  return res.location;
}

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  admin.d1 = d1;
  sqlite
    .prepare(
      `INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES ('user-1', 'Admin', 'a@example.test', 'admin', ?, ?)`,
    )
    .run(NOW, NOW);
  deps = {
    env: { DB: d1 } as unknown as App.Platform["env"],
    platform: undefined,
    content: {
      listWebhooksByEvent: async () => [],
    } as unknown as ContentProvider,
    actorId: "user-1",
    via: "admin",
  };
});

describe("migration 0077", () => {
  it("seeds one default location that owns every existing level", async () => {
    const all = await listLocations(d1);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      id: "default",
      isDefault: true,
      active: true,
      fulfilsOnline: true,
    });
    expect(await fulfilmentLocationId(d1)).toBe("default");
    const cols = sqlite
      .prepare(`PRAGMA table_info(shop_inventory_reservations)`)
      .all() as Array<{ name: string; dflt_value: string | null }>;
    expect(cols.find((c) => c.name === "location_id")?.dflt_value).toBe(
      "'default'",
    );
  });

  it("allows only one default row", () => {
    expect(() =>
      sqlite
        .prepare(
          `INSERT INTO shop_locations (id, name, is_default, created_at, updated_at) VALUES ('x', 'X', 1, ?, ?)`,
        )
        .run(NOW, NOW),
    ).toThrow(/UNIQUE/);
  });
});

describe("location rules", () => {
  it("validates input", () => {
    expect(parseLocationInput({ name: " " })).toEqual({
      ok: false,
      error: "name_required",
    });
    expect(parseLocationInput({ name: "x".repeat(81) })).toEqual({
      ok: false,
      error: "name_too_long",
    });
    expect(
      parseLocationInput({ name: "A", isDefault: true, active: false }),
    ).toEqual({
      ok: false,
      error: "default_must_be_active",
    });
    expect(
      parseLocationInput({
        name: "A",
        isDefault: "on",
        fulfilsOnline: "false",
      }),
    ).toEqual({
      ok: false,
      error: "default_must_fulfil",
    });
    const ok = parseLocationInput({
      name: " Siam ",
      line1: "1 Rama I",
      province: "Bangkok",
    });
    expect(ok).toMatchObject({
      ok: true,
      input: {
        name: "Siam",
        address: { line1: "1 Rama I", province: "Bangkok" },
        active: true,
      },
    });
  });

  it("moves the default in one step and keeps exactly one", async () => {
    const w = await warehouse();
    const res = await makeDefaultLocation(admin, w.id);
    expect(res.ok).toBe(true);
    const all = await listLocations(d1);
    expect(all.filter((l) => l.isDefault).map((l) => l.id)).toEqual([w.id]);
    expect(await fulfilmentLocationId(d1)).toBe(w.id);
    // The old default cannot be switched off while it was default, but
    // now it can.
    const off = await saveLocation(admin, "default", {
      name: "Main location",
      active: false,
    });
    expect(off.ok).toBe(true);
  });

  it("refuses to unset or switch off the default, and duplicate names", async () => {
    expect(
      await saveLocation(admin, "default", {
        name: "Main location",
        isDefault: false,
      }),
    ).toEqual({
      ok: false,
      error: "cannot_unset_default",
    });
    const before = (await listLocations(d1))[0];
    const off = await updateLocation(d1, "default", {
      ...before,
      active: false,
      isDefault: true,
    });
    expect(off).toEqual({ ok: false, error: "default_must_be_active" });
    await warehouse("Bang Na");
    expect(await saveLocation(admin, null, { name: "bang na" })).toEqual({
      ok: false,
      error: "name_taken",
    });
  });

  it("deletes only a location that never held stock", async () => {
    const empty = await warehouse("Empty");
    const used = await warehouse("Used");
    seed("v1", 0);
    await adjustStock(deps, {
      variantId: "v1",
      locationId: used.id,
      mode: "delta",
      qty: 2,
      reason: "adjust_received",
    });
    await adjustStock(deps, {
      variantId: "v1",
      locationId: used.id,
      mode: "delta",
      qty: -2,
      reason: "adjust_lost",
    });
    expect(await removeLocation(admin, used.id)).toEqual({
      ok: false,
      error: "in_use",
    });
    expect(await removeLocation(admin, "default")).toEqual({
      ok: false,
      error: "cannot_unset_default",
    });
    expect(await removeLocation(admin, empty.id)).toEqual({ ok: true });
    expect((await listLocations(d1)).map((l) => l.name).sort()).toEqual([
      "Main location",
      "Used",
    ]);
    expect(audits("location.").map((a) => a.action)).toEqual([
      "location.deleted",
    ]);
  });

  it("audits saves with before and after", async () => {
    const res = await saveLocation(admin, null, {
      name: "Shop",
      fulfilsOnline: false,
    });
    expect(res.ok).toBe(true);
    const id = res.ok ? res.location.id : "";
    await saveLocation(admin, id, { name: "Shop 2", fulfilsOnline: false });
    const rows = audits("location.");
    expect(rows.map((r) => r.action)).toEqual([
      "location.created",
      "location.updated",
    ]);
    expect(JSON.parse(rows[1].metadata)).toMatchObject({
      via: "admin",
      name: "Shop 2",
      before: { name: "Shop" },
    });
  });

  it("summarises stock per location", async () => {
    const w = await warehouse();
    seed("v1", 5);
    seed("v2", 0);
    await adjustStock(deps, {
      variantId: "v2",
      locationId: w.id,
      mode: "set",
      qty: 7,
      reason: "count",
    });
    const sum = await listLocationSummaries(d1);
    expect(sum.map((l) => [l.id, l.onHand, l.stocked])).toEqual([
      ["default", 5, 1],
      [w.id, 7, 1],
    ]);
  });
});

describe("checkout uses the default location", () => {
  it("reserves, releases and commits at the location the hold was taken", async () => {
    const w = await warehouse();
    seed("v1", 3);
    await adjustStock(deps, {
      variantId: "v1",
      locationId: w.id,
      mode: "set",
      qty: 10,
      reason: "count",
    });
    await makeDefaultLocation(admin, w.id);

    const held = await reserveVariant(d1, "v1", 4);
    expect(held).toMatchObject({
      ok: true,
      locationId: w.id,
      onHand: 10,
      reserved: 4,
    });
    expect(level("v1", "default")).toEqual({ onHand: 3, reserved: 0 });

    // The default moves back; the hold still belongs to the warehouse.
    await makeDefaultLocation(admin, "default");
    await releaseVariant(d1, "v1", 1, w.id);
    expect(level("v1", w.id)).toEqual({ onHand: 10, reserved: 3 });
    await commitVariantSale(d1, "v1", 3, {
      refType: "order",
      refId: "o1",
      locationId: w.id,
    });
    expect(level("v1", w.id)).toEqual({ onHand: 7, reserved: 0 });
    expect(level("v1", "default")).toEqual({ onHand: 3, reserved: 0 });

    // New holds come from the (new) default.
    expect(await reserveVariant(d1, "v1", 4)).toMatchObject({
      ok: false,
      reason: "OUT_OF_STOCK",
    });
    expect(await reserveVariant(d1, "v1", 3)).toMatchObject({
      ok: true,
      locationId: "default",
    });
    expect(await ledgerMismatches(d1)).toEqual([]);
  });

  it("a real checkout holds and sells from the default location", async () => {
    const w = await warehouse();
    seed("v1", 2);
    await adjustStock(deps, {
      variantId: "v1",
      locationId: w.id,
      mode: "set",
      qty: 10,
      reason: "count",
    });
    await makeDefaultLocation(admin, w.id);
    const carts = new CartService(d1);
    const cart = await carts.ensureCart({ sessionId: "s1", userId: null });
    // More than the old default holds: only the warehouse can sell it.
    await carts.addItem({ cartId: cart.id, variantId: "v1", quantity: 3 });
    await carts.assertReadyForCheckout(cart.id);
    const { reservations } = await carts.startCheckout({
      cartId: cart.id,
      email: "b@example.com",
    });
    const orders = new OrderService(d1, { emitEvent: () => {} });
    const { orderId } = await orders.createFromCart({
      cartId: cart.id,
      email: "b@example.com",
      providerName: "beam",
      discountSatang: 0,
      discountId: null,
      userId: null,
    });
    await carts.linkHoldsToOrder(
      reservations.map((r) => r.cartItemId),
      orderId,
    );
    expect(
      sqlite
        .prepare(
          `SELECT location_id AS loc FROM shop_inventory_reservations WHERE order_id = ?`,
        )
        .all(orderId),
    ).toEqual([{ loc: w.id }]);
    expect(level("v1", w.id)).toEqual({ onHand: 10, reserved: 3 });
    // The default moves before payment lands; the sale still comes
    // out of the warehouse.
    await makeDefaultLocation(admin, "default");
    await orders.markPaid({ orderId, providerChargeId: "ch_1" });
    expect(level("v1", w.id)).toEqual({ onHand: 7, reserved: 0 });
    expect(level("v1", "default")).toEqual({ onHand: 2, reserved: 0 });
    expect(
      sqlite
        .prepare(
          `SELECT location_id AS loc, delta, reason, ref_id AS ref FROM shop_inventory_movements WHERE reason = 'sale'`,
        )
        .all(),
    ).toEqual([{ loc: w.id, delta: -3, reason: "sale", ref: orderId }]);
    expect(await ledgerMismatches(d1)).toEqual([]);
  });

  it("the stock master sets the default location's count", async () => {
    const w = await warehouse();
    seed("v1", 3);
    await makeDefaultLocation(admin, w.id);
    const res = await setOnHand(d1, {
      sku: "SKU-V1",
      onHand: 9,
      observedAt: null,
    });
    expect(res).toMatchObject({ applied: true });
    expect(level("v1", w.id)).toEqual({ onHand: 9, reserved: 0 });
    expect(level("v1", "default")).toEqual({ onHand: 3, reserved: 0 });
  });
});

describe("inventory page with locations", () => {
  it("lists one row per location with its name and adjusts into a new one", async () => {
    const w = await warehouse("Bang Na");
    seed("v1", 3);
    const res = await adjustStock(deps, {
      variantId: "v1",
      locationId: w.id,
      mode: "delta",
      qty: 4,
      reason: "adjust_received",
    });
    expect(res).toMatchObject({
      ok: true,
      locationId: w.id,
      previousOnHand: 0,
      onHand: 4,
    });
    const rows = await loadInventoryRows(d1, "en");
    expect(rows.map((r) => [r.locationName, r.onHand])).toEqual([
      ["Main location", 3],
      ["Bang Na", 4],
    ]);
  });

  it("refuses a switched-off or unknown location", async () => {
    const w = await warehouse("Old");
    await saveLocation(admin, w.id, { name: "Old", active: false });
    seed("v1", 3);
    for (const locationId of [w.id, "nope"]) {
      expect(
        await adjustStock(deps, {
          variantId: "v1",
          locationId,
          mode: "delta",
          qty: 1,
          reason: "adjust_received",
        }),
      ).toMatchObject({ ok: false, error: "bad_location" });
    }
  });

  it("CSV import reads locations by name or id and can start stock there", async () => {
    const w = await warehouse("Bang Na");
    seed("v1", 3);
    const parsed = parseStockCsv(
      `sku,location,on_hand\nSKU-V1,bang na,5\nSKU-V1,,4\nSKU-V1,Nowhere,1\nSKU-V1,${w.id},6\n`,
    );
    if (!parsed.ok) throw new Error(parsed.error);
    const plan = await planStockImport(d1, "en", parsed.rows);
    expect(
      plan.rows.map((r) => [
        r.kind,
        r.locationId,
        r.from,
        r.to,
        r.error ?? null,
      ]),
    ).toEqual([
      ["update", w.id, 0, 5, null],
      ["update", "default", 3, 4, null],
      ["error", "Nowhere", null, null, "unknown_location"],
      ["error", w.id, null, null, "duplicate_sku"],
    ]);
  });
});

describe("Tonbab owns stock", () => {
  it("makes locations read-only", async () => {
    sqlite
      .prepare(
        `INSERT INTO connectors (id, kind, status, capabilities, created_at, updated_at)
         VALUES ('c1', 'tonbab', 'active', '["inventory.sync"]', ?, ?)`,
      )
      .run(NOW, NOW);
    expect(await saveLocation(admin, null, { name: "Shop" })).toEqual({
      ok: false,
      error: "managed",
    });
    expect(await removeLocation(admin, "default")).toEqual({
      ok: false,
      error: "managed",
    });
    expect(await makeDefaultLocation(admin, "default")).toEqual({
      ok: false,
      error: "managed",
    });
  });
});

describe("Admin API", () => {
  const key = { id: "key-1", createdBy: "user-1" };

  it("creates, lists, updates and deletes", async () => {
    const created = await createLocationViaApi(d1, key, {
      name: "Bang Na",
      address: { province: "Bangkok" },
      fulfils_online: false,
    });
    expect(created).toMatchObject({
      name: "Bang Na",
      address: { province: "Bangkok" },
      is_default: false,
      fulfils_online: false,
      active: true,
      on_hand: 0,
    });
    const listed = await listLocationsViaApi(d1);
    expect(listed.data.map((l) => l.id)).toEqual(["default", created.id]);
    // Left-out fields keep their value.
    const renamed = await updateLocationViaApi(d1, key, created.id, {
      name: "Bang Na 2",
    });
    expect(renamed).toMatchObject({
      name: "Bang Na 2",
      fulfils_online: false,
      address: { province: "Bangkok" },
    });
    expect(await deleteLocationViaApi(d1, key, created.id)).toEqual({
      id: created.id,
      deleted: true,
    });
    expect(JSON.parse(audits("location.created")[0].metadata).via).toBe(
      "admin_api",
    );
  });

  it("maps errors", async () => {
    const err = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e) {
        return e instanceof AdminApiError ? [e.status, e.code] : e;
      }
      return "no error";
    };
    expect(await err(createLocationViaApi(d1, key, { name: "" }))).toEqual([
      400,
      "invalid_request",
    ]);
    expect(await err(createLocationViaApi(d1, key, [1]))).toEqual([
      400,
      "invalid_request",
    ]);
    expect(
      await err(updateLocationViaApi(d1, key, "nope", { name: "X" })),
    ).toEqual([404, "not_found"]);
    expect(
      await err(
        updateLocationViaApi(d1, key, "default", { is_default: false }),
      ),
    ).toEqual([409, "conflict"]);
    expect(
      await err(createLocationViaApi(d1, key, { name: "main LOCATION" })),
    ).toEqual([409, "conflict"]);
  });
});
