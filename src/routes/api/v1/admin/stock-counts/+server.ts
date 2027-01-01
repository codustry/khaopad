/** GET / POST /api/v1/admin/stock-counts. See $lib/server/admin-api/stock-ops.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  createStockCountViaApi,
  listStockCountsViaApi,
} from "$lib/server/admin-api/stock-ops";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = (event) =>
  adminApi({ scope: "inventory:read" }, async (ctx) => ({
    body: await listStockCountsViaApi(ctx.db, event.url),
  }))(event);

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    status: 201,
    body: await createStockCountViaApi(ctx.db, ctx.key, ctx.json()),
  }))(event);
