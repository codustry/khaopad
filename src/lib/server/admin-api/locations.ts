/**
 * Admin API for stock locations (#368, part 3). Same rules as the
 * admin page (locations-admin.ts): Tonbab lock, one default that stays
 * active and sends online orders, delete only when never stocked.
 */
import {
  listLocationSummaries,
  removeLocation,
  saveLocation,
  type LocationSummary,
  type LocationWriteError,
} from "$lib/server/shop/locations-admin";
import { getLocation } from "$plugins/shop/locations";
import { AdminApiError, type AdminApiErrorCode } from "./errors";

type Key = { id: string; createdBy: string | null };

const ERRORS: Record<LocationWriteError, [number, AdminApiErrorCode, string]> =
  {
    name_required: [400, "invalid_request", "name is required."],
    name_too_long: [400, "invalid_request", "name is at most 80 characters."],
    name_taken: [409, "conflict", "Another location has this name."],
    default_must_be_active: [
      400,
      "invalid_request",
      "The default location must be active.",
    ],
    default_must_fulfil: [
      400,
      "invalid_request",
      "The default location must fulfil online orders.",
    ],
    cannot_unset_default: [
      409,
      "conflict",
      "Make another location the default first.",
    ],
    not_found: [404, "not_found", "No such location."],
    in_use: [
      409,
      "conflict",
      "This location has held stock. Set active to false instead.",
    ],
    managed: [
      409,
      "conflict",
      "Stock is managed in Tonbab while it is connected. Change locations there.",
    ],
  };

function fail(error: LocationWriteError, id?: string): never {
  const [status, code, message] = ERRORS[error];
  throw new AdminApiError(status, code, message, id ? { id } : undefined);
}

export function locationJson(l: LocationSummary) {
  return {
    id: l.id,
    name: l.name,
    address: l.address,
    is_default: l.isDefault,
    fulfils_online: l.fulfilsOnline,
    active: l.active,
    on_hand: l.onHand,
    stocked_items: l.stocked,
    created_at: l.createdAt,
    updated_at: l.updatedAt,
  };
}

export async function listLocationsViaApi(d1: D1Database) {
  return { data: (await listLocationSummaries(d1)).map(locationJson) };
}

async function one(d1: D1Database, id: string) {
  const l = (await listLocationSummaries(d1)).find((x) => x.id === id);
  if (!l) fail("not_found", id);
  return locationJson(l);
}

type Body = {
  name?: unknown;
  address?: unknown;
  is_default?: unknown;
  fulfils_online?: unknown;
  active?: unknown;
};

function asBody(input: unknown): Body {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new AdminApiError(400, "invalid_request", "Body must be an object.");
  }
  return input as Body;
}

export async function createLocationViaApi(
  d1: D1Database,
  key: Key,
  input: unknown,
) {
  const b = asBody(input);
  const res = await saveLocation(
    { d1, actorId: key.createdBy, via: "admin_api" },
    null,
    {
      name: b.name,
      address: b.address,
      isDefault: b.is_default,
      fulfilsOnline: b.fulfils_online,
      active: b.active,
    },
  );
  if (!res.ok) fail(res.error);
  return one(d1, res.location.id);
}

/** Fields left out keep their current value. */
export async function updateLocationViaApi(
  d1: D1Database,
  key: Key,
  id: string,
  input: unknown,
) {
  const b = asBody(input);
  const current = await getLocation(d1, id);
  if (!current) fail("not_found", id);
  const res = await saveLocation(
    { d1, actorId: key.createdBy, via: "admin_api" },
    id,
    {
      name: b.name ?? current.name,
      address: b.address ?? current.address,
      isDefault: b.is_default ?? current.isDefault,
      fulfilsOnline: b.fulfils_online ?? current.fulfilsOnline,
      active: b.active ?? current.active,
    },
  );
  if (!res.ok) fail(res.error, id);
  return one(d1, id);
}

export async function deleteLocationViaApi(
  d1: D1Database,
  key: Key,
  id: string,
) {
  const res = await removeLocation(
    { d1, actorId: key.createdBy, via: "admin_api" },
    id,
  );
  if (!res.ok) fail(res.error, id);
  return { id, deleted: true };
}
