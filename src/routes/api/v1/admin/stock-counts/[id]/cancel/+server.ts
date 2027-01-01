/** POST /api/v1/admin/stock-counts/{id}/cancel. See $lib/server/admin-api/stock-ops.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { cancelStockCountViaApi } from "$lib/server/admin-api/stock-ops";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await cancelStockCountViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.id),
    ),
  }))(event);
