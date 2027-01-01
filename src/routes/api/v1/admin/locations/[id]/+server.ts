/** PUT / DELETE /api/v1/admin/locations/{id}. See $lib/server/admin-api/locations.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  deleteLocationViaApi,
  updateLocationViaApi,
} from "$lib/server/admin-api/locations";
import type { RequestHandler } from "./$types";

export const PUT: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await updateLocationViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
      ctx.json(),
    ),
  }))(event);

export const DELETE: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await deleteLocationViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
    ),
  }))(event);
