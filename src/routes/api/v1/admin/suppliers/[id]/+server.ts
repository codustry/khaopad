/** PUT / DELETE /api/v1/admin/suppliers/{id}. See $lib/server/admin-api/purchasing.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  deleteSupplierViaApi,
  updateSupplierViaApi,
} from "$lib/server/admin-api/purchasing";
import type { RequestHandler } from "./$types";

export const PUT: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await updateSupplierViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
      ctx.json(),
    ),
  }))(event);

export const DELETE: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await deleteSupplierViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
    ),
  }))(event);
