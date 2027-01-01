/** PUT /api/v1/admin/inventory/{sku}/reorder — reorder point and qty. See $lib/server/admin-api/stock-reports.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { setReorderViaApi } from "$lib/server/admin-api/stock-reports";
import type { RequestHandler } from "./$types";

export const PUT: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await setReorderViaApi(
      ctx.db,
      ctx.key,
      decodeURIComponent(event.params.sku),
      ctx.json(),
    ),
  }))(event);
