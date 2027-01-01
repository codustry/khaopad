/** GET / POST /api/v1/admin/purchase-orders. See $lib/server/admin-api/purchasing.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  createPurchaseOrderViaApi,
  listPurchaseOrdersViaApi,
} from "$lib/server/admin-api/purchasing";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = (event) =>
  adminApi({ scope: "inventory:read" }, async (ctx) => ({
    body: await listPurchaseOrdersViaApi(ctx.db, event.url),
  }))(event);

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    status: 201,
    body: await createPurchaseOrderViaApi(ctx.db, ctx.key, ctx.json()),
  }))(event);
