/** POST /api/v1/admin/purchase-orders/{id}/status — order, close or cancel. See $lib/server/admin-api/purchasing.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { transitionPurchaseOrderViaApi } from "$lib/server/admin-api/purchasing";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await transitionPurchaseOrderViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
      ctx.json(),
    ),
  }))(event);
