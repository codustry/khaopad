/** GET / PUT (counted quantities) / DELETE /api/v1/admin/stock-counts/{id}. See $lib/server/admin-api/stock-ops.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  deleteStockCountViaApi,
  getStockCountViaApi,
  recordStockCountViaApi,
} from "$lib/server/admin-api/stock-ops";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = (event) =>
  adminApi({ scope: "inventory:read" }, async (ctx) => ({
    body: await getStockCountViaApi(
      ctx.db,
      decodeURIComponent(event.params.id),
    ),
  }))(event);

export const PUT: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await recordStockCountViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
      ctx.json(),
    ),
  }))(event);

export const DELETE: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await deleteStockCountViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
    ),
  }))(event);
