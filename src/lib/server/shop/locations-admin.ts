/**
 * Location writes for the admin page, the Admin API and MCP (#368,
 * part 3). One place for the rules every caller shares: admin role is
 * checked by the caller; this adds the Tonbab lock and the audit row.
 *
 * While Tonbab owns stock (`stockOwner()`), locations are read-only
 * here too: Tonbab decides where stock sits.
 */
import { logAudit } from "$lib/server/audit";
import { stockOwner } from "$lib/server/connectors/tonbab";
import {
  createLocation,
  deleteLocation,
  listLocations,
  parseLocationInput,
  updateLocation,
  type LocationError,
  type ShopLocation,
} from "$plugins/shop/locations";

export type LocationWriteError = LocationError | "managed";

export type LocationSummary = ShopLocation & {
  /** Units on hand across tracked variants. */
  onHand: number;
  /** Variants with stock here (on hand not zero). */
  stocked: number;
};

/** Every location with what it holds, default first. */
export async function listLocationSummaries(
  d1: D1Database,
): Promise<LocationSummary[]> {
  const [locations, totals] = await Promise.all([
    listLocations(d1),
    d1
      .prepare(
        `SELECT l.location_id AS id, COALESCE(SUM(l.on_hand), 0) AS onHand,
                SUM(CASE WHEN l.on_hand <> 0 THEN 1 ELSE 0 END) AS stocked
         FROM shop_inventory_levels l
         JOIN shop_inventory_items i ON i.id = l.item_id AND i.tracked = 1
         GROUP BY l.location_id`,
      )
      .all<{ id: string; onHand: number; stocked: number }>(),
  ]);
  const byId = new Map((totals.results ?? []).map((t) => [t.id, t]));
  return locations.map((l) => ({
    ...l,
    onHand: byId.get(l.id)?.onHand ?? 0,
    stocked: byId.get(l.id)?.stocked ?? 0,
  }));
}

type Deps = { d1: D1Database; actorId: string | null; via: string };

async function locked(d1: D1Database): Promise<boolean> {
  return Boolean(await stockOwner(d1));
}

export async function saveLocation(
  deps: Deps,
  id: string | null,
  raw: Record<string, unknown>,
): Promise<
  | { ok: true; location: ShopLocation; created: boolean }
  | { ok: false; error: LocationWriteError }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const parsed = parseLocationInput(raw);
  if (!parsed.ok) return parsed;
  let before: ShopLocation | null = null;
  let res:
    { ok: true; location: ShopLocation } | { ok: false; error: LocationError };
  if (id) {
    const updated = await updateLocation(deps.d1, id, parsed.input);
    if (updated.ok) before = updated.before;
    res = updated;
  } else {
    res = await createLocation(deps.d1, parsed.input);
  }
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    id ? "location.updated" : "location.created",
    res.location.id,
    {
      via: deps.via,
      name: res.location.name,
      active: res.location.active,
      fulfilsOnline: res.location.fulfilsOnline,
      isDefault: res.location.isDefault,
      ...(before
        ? {
            before: {
              name: before.name,
              active: before.active,
              fulfilsOnline: before.fulfilsOnline,
              isDefault: before.isDefault,
            },
          }
        : {}),
    },
  );
  return { ok: true, location: res.location, created: !id };
}

/** Make a location the default: checkout reserves from it from now on. */
export async function makeDefaultLocation(
  deps: Deps,
  id: string,
): Promise<
  | { ok: true; location: ShopLocation }
  | { ok: false; error: LocationWriteError }
> {
  const current = (await listLocations(deps.d1)).find((l) => l.id === id);
  if (!current) return { ok: false, error: "not_found" };
  return saveLocation(deps, id, {
    name: current.name,
    address: current.address,
    active: true,
    fulfilsOnline: true,
    isDefault: true,
  });
}

export async function removeLocation(
  deps: Deps,
  id: string,
): Promise<{ ok: true } | { ok: false; error: LocationWriteError }> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const current = (await listLocations(deps.d1)).find((l) => l.id === id);
  const res = await deleteLocation(deps.d1, id);
  if (!res.ok) return res;
  await logAudit(deps.d1, deps.actorId, "location.deleted", id, {
    via: deps.via,
    name: current?.name ?? null,
  });
  return { ok: true };
}
