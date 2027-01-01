/** GET / PUT / DELETE /api/v1/admin/transfers/{id}. See $lib/server/admin-api/stock-ops.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  deleteTransferViaApi,
  getTransferViaApi,
  updateTransferViaApi,
} from "$lib/server/admin-api/stock-ops";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = (event) =>
  adminApi({ scope: "inventory:read" }, async (ctx) => ({
    body: await getTransferViaApi(ctx.db, decodeURIComponent(event.params.id)),
  }))(event);

export const PUT: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await updateTransferViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
      ctx.json(),
    ),
  }))(event);

export const DELETE: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await deleteTransferViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
    ),
  }))(event);
