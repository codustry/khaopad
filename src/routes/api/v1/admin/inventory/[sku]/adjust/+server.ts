/** POST /api/v1/admin/inventory/{sku}/adjust — reason-coded stock change. See $lib/server/admin-api/stock-ledger.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { adjustStockViaApi } from "$lib/server/admin-api/stock-ledger";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await adjustStockViaApi(
      {
        env: ctx.env,
        content: ctx.content,
        platform: ctx.platform,
        apiKey: ctx.key,
      },
      decodeURIComponent(event.params.sku),
      ctx.json(),
    ),
  }))(event);
