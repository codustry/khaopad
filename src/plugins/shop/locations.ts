/**
 * Stock locations (#368, part 3): shops, warehouses, a market stall.
 *
 * `shop_inventory_levels.location_id` has existed since v3; this gives
 * it a table. One location is the default, and the default is the one
 * checkout reserves from (it must be active and fulfil online orders).
 * Multi-location allocation (picking the nearest location per order)
 * is out of scope for v1.
 *
 * The seeded row keeps the id `default`, so every level and ledger row
 * written before 0077 already belongs to a real location.
 */
import { nanoid } from "nanoid";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

export const SEED_LOCATION_ID = "default";

/**
 * SQL for "the location checkout uses": the active default, falling
 * back to `default` so a site that somehow has none still sells.
 * Inline it in a query instead of a round trip.
 */
export const FULFILMENT_LOCATION_SQL = `COALESCE((SELECT id FROM shop_locations WHERE is_default = 1 AND active = 1 LIMIT 1), 'default')`;

/** Drizzle condition: `column` is the fulfilment location. */
export function atFulfilmentLocation(column: SQLWrapper): SQL {
  return sql`${column} = ${sql.raw(FULFILMENT_LOCATION_SQL)}`;
}

export type LocationAddress = {
  line1?: string;
  line2?: string;
  district?: string;
  province?: string;
  postcode?: string;
  country?: string;
  phone?: string;
};

export type ShopLocation = {
  id: string;
  name: string;
  address: LocationAddress;
  isDefault: boolean;
  fulfilsOnline: boolean;
  active: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
};

type Row = {
  id: string;
  name: string;
  address_json: string | null;
  is_default: number;
  fulfils_online: number;
  active: number;
  position: number;
  created_at: string;
  updated_at: string;
};

function toLocation(r: Row): ShopLocation {
  let address: LocationAddress;
  try {
    address = r.address_json
      ? (JSON.parse(r.address_json) as LocationAddress)
      : {};
  } catch {
    address = {};
  }
  return {
    id: r.id,
    name: r.name,
    address,
    isDefault: r.is_default === 1,
    fulfilsOnline: r.fulfils_online === 1,
    active: r.active === 1,
    position: r.position,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function listLocations(d1: D1Database): Promise<ShopLocation[]> {
  const res = await d1
    .prepare(
      `SELECT * FROM shop_locations ORDER BY is_default DESC, active DESC, position, name COLLATE NOCASE`,
    )
    .all<Row>();
  return (res.results ?? []).map(toLocation);
}

export async function getLocation(
  d1: D1Database,
  id: string,
): Promise<ShopLocation | null> {
  const r = await d1
    .prepare(`SELECT * FROM shop_locations WHERE id = ?1`)
    .bind(id)
    .first<Row>();
  return r ? toLocation(r) : null;
}

/** The id checkout reserves from. */
export async function fulfilmentLocationId(d1: D1Database): Promise<string> {
  const r = await d1
    .prepare(`SELECT ${FULFILMENT_LOCATION_SQL} AS id`)
    .first<{ id: string }>();
  return r?.id ?? SEED_LOCATION_ID;
}

export async function isActiveLocation(
  d1: D1Database,
  id: string,
): Promise<boolean> {
  const r = await d1
    .prepare(`SELECT 1 AS ok FROM shop_locations WHERE id = ?1 AND active = 1`)
    .bind(id)
    .first<{ ok: number }>();
  return Boolean(r);
}

export type LocationInput = {
  name: string;
  address: LocationAddress;
  fulfilsOnline: boolean;
  active: boolean;
  isDefault: boolean;
};

export type LocationError =
  | "name_required"
  | "name_too_long"
  | "name_taken"
  | "default_must_be_active"
  | "default_must_fulfil"
  | "cannot_unset_default"
  | "not_found"
  | "in_use";

const ADDRESS_KEYS = [
  "line1",
  "line2",
  "district",
  "province",
  "postcode",
  "country",
  "phone",
] as const;

/** Validates raw fields (form or JSON). Pure. */
export function parseLocationInput(
  raw: Record<string, unknown>,
): { ok: true; input: LocationInput } | { ok: false; error: LocationError } {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return { ok: false, error: "name_required" };
  if (name.length > 80) return { ok: false, error: "name_too_long" };
  const rawAddress =
    raw.address && typeof raw.address === "object"
      ? (raw.address as Record<string, unknown>)
      : raw;
  const address: LocationAddress = {};
  for (const k of ADDRESS_KEYS) {
    const v = rawAddress[k];
    if (typeof v === "string" && v.trim()) address[k] = v.trim().slice(0, 200);
  }
  const bool = (v: unknown, fallback: boolean) =>
    v === undefined || v === null
      ? fallback
      : v === true || v === "true" || v === "on" || v === "1" || v === 1;
  const isDefault = bool(raw.isDefault ?? raw.is_default, false);
  const active = bool(raw.active, true);
  const fulfilsOnline = bool(raw.fulfilsOnline ?? raw.fulfils_online, true);
  if (isDefault && !active)
    return { ok: false, error: "default_must_be_active" };
  if (isDefault && !fulfilsOnline)
    return { ok: false, error: "default_must_fulfil" };
  return {
    ok: true,
    input: { name, address, fulfilsOnline, active, isDefault },
  };
}

async function nameTaken(
  d1: D1Database,
  name: string,
  exceptId: string | null,
) {
  const r = await d1
    .prepare(
      `SELECT 1 AS ok FROM shop_locations WHERE name = ?1 COLLATE NOCASE AND id <> ?2`,
    )
    .bind(name, exceptId ?? "")
    .first<{ ok: number }>();
  return Boolean(r);
}

/** Statements that make `id` the only default, in one batch. */
function makeDefaultStatements(d1: D1Database, id: string, now: string) {
  return [
    d1
      .prepare(
        `UPDATE shop_locations SET is_default = 0, updated_at = ?2 WHERE is_default = 1 AND id <> ?1`,
      )
      .bind(id, now),
    d1
      .prepare(
        `UPDATE shop_locations SET is_default = 1, active = 1, fulfils_online = 1, updated_at = ?2 WHERE id = ?1`,
      )
      .bind(id, now),
  ];
}

export async function createLocation(
  d1: D1Database,
  input: LocationInput,
): Promise<
  { ok: true; location: ShopLocation } | { ok: false; error: LocationError }
> {
  if (await nameTaken(d1, input.name, null))
    return { ok: false, error: "name_taken" };
  const id = `loc_${nanoid(10)}`;
  const now = new Date().toISOString();
  const pos = await d1
    .prepare(`SELECT COALESCE(MAX(position), 0) + 1 AS p FROM shop_locations`)
    .first<{ p: number }>();
  const statements = [
    d1
      .prepare(
        `INSERT INTO shop_locations (id, name, address_json, is_default, fulfils_online, active, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, 0, ?4, ?5, ?6, ?7, ?7)`,
      )
      .bind(
        id,
        input.name,
        JSON.stringify(input.address),
        input.fulfilsOnline ? 1 : 0,
        input.active ? 1 : 0,
        pos?.p ?? 1,
        now,
      ),
    ...(input.isDefault ? makeDefaultStatements(d1, id, now) : []),
  ];
  await d1.batch(statements);
  return { ok: true, location: (await getLocation(d1, id))! };
}

export async function updateLocation(
  d1: D1Database,
  id: string,
  input: LocationInput,
): Promise<
  | { ok: true; location: ShopLocation; before: ShopLocation }
  | { ok: false; error: LocationError }
> {
  const before = await getLocation(d1, id);
  if (!before) return { ok: false, error: "not_found" };
  // The default moves by making another location the default, never by
  // switching it off here: checkout always needs one.
  if (before.isDefault && !input.isDefault)
    return { ok: false, error: "cannot_unset_default" };
  if (before.isDefault && !input.active)
    return { ok: false, error: "default_must_be_active" };
  if (before.isDefault && !input.fulfilsOnline)
    return { ok: false, error: "default_must_fulfil" };
  if (await nameTaken(d1, input.name, id))
    return { ok: false, error: "name_taken" };
  const now = new Date().toISOString();
  await d1.batch([
    d1
      .prepare(
        `UPDATE shop_locations SET name = ?2, address_json = ?3, fulfils_online = ?4, active = ?5, updated_at = ?6 WHERE id = ?1`,
      )
      .bind(
        id,
        input.name,
        JSON.stringify(input.address),
        input.fulfilsOnline ? 1 : 0,
        input.active ? 1 : 0,
        now,
      ),
    ...(input.isDefault && !before.isDefault
      ? makeDefaultStatements(d1, id, now)
      : []),
  ]);
  return { ok: true, location: (await getLocation(d1, id))!, before };
}

/** Stock and holds at a location: what blocks deleting it. */
export async function locationUsage(
  d1: D1Database,
  id: string,
): Promise<{
  onHand: number;
  reserved: number;
  movements: number;
  openHolds: number;
}> {
  const [lv, mv, holds] = await d1.batch([
    d1
      .prepare(
        `SELECT COALESCE(SUM(on_hand), 0) AS onHand, COALESCE(SUM(reserved), 0) AS reserved FROM shop_inventory_levels WHERE location_id = ?1`,
      )
      .bind(id),
    d1
      .prepare(
        `SELECT COUNT(*) AS n FROM shop_inventory_movements WHERE location_id = ?1`,
      )
      .bind(id),
    d1
      .prepare(
        `SELECT COUNT(*) AS n FROM shop_inventory_reservations WHERE location_id = ?1 AND released_at IS NULL`,
      )
      .bind(id),
  ]);
  const l = (lv.results?.[0] ?? {}) as { onHand?: number; reserved?: number };
  return {
    onHand: l.onHand ?? 0,
    reserved: l.reserved ?? 0,
    movements: ((mv.results?.[0] ?? {}) as { n?: number }).n ?? 0,
    openHolds: ((holds.results?.[0] ?? {}) as { n?: number }).n ?? 0,
  };
}

/**
 * Delete a location that never held stock. One with history is
 * deactivated instead, so its ledger rows keep a name.
 */
export async function deleteLocation(
  d1: D1Database,
  id: string,
): Promise<{ ok: true } | { ok: false; error: LocationError }> {
  const loc = await getLocation(d1, id);
  if (!loc) return { ok: false, error: "not_found" };
  if (loc.isDefault) return { ok: false, error: "cannot_unset_default" };
  const u = await locationUsage(d1, id);
  if (u.onHand !== 0 || u.reserved !== 0 || u.movements > 0 || u.openHolds > 0)
    return { ok: false, error: "in_use" };
  await d1.batch([
    d1
      .prepare(`DELETE FROM shop_inventory_levels WHERE location_id = ?1`)
      .bind(id),
    d1.prepare(`DELETE FROM shop_locations WHERE id = ?1`).bind(id),
  ]);
  return { ok: true };
}
