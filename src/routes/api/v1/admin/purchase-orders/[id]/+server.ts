/** GET / PUT / DELETE /api/v1/admin/purchase-orders/{id}. See $lib/server/admin-api/purchasing.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  deletePurchaseOrderViaApi,
  getPurchaseOrderViaApi,
  updatePurchaseOrderViaApi,
} from "$lib/server/admin-api/purchasing";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = (event) =>
  adminApi({ scope: "inventory:read" }, async (ctx) => ({
    body: await getPurchaseOrderViaApi(
      ctx.db,
      decodeURIComponent(event.params.id),
    ),
  }))(event);

export const PUT: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await updatePurchaseOrderViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
      ctx.json(),
    ),
  }))(event);

export const DELETE: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await deletePurchaseOrderViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
    ),
  }))(event);
