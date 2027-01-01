/** POST /api/v1/admin/purchase-orders/{id}/receive — book stock in. See $lib/server/admin-api/purchasing.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { receivePurchaseOrderViaApi } from "$lib/server/admin-api/purchasing";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await receivePurchaseOrderViaApi(
      {
        env: ctx.env,
        content: ctx.content,
        platform: ctx.platform,
        apiKey: ctx.key,
      },
      decodeURIComponent(event.params.id),
      ctx.json(),
    ),
  }))(event);
