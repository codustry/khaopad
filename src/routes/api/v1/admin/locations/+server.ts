/** GET / POST /api/v1/admin/locations — stock locations. See $lib/server/admin-api/locations.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  createLocationViaApi,
  listLocationsViaApi,
} from "$lib/server/admin-api/locations";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = (event) =>
  adminApi({ scope: "inventory:read" }, async (ctx) => ({
    body: await listLocationsViaApi(ctx.db),
  }))(event);

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    status: 201,
    body: await createLocationViaApi(ctx.db, ctx.key, ctx.json()),
  }))(event);
