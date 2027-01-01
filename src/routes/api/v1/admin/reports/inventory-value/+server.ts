/** GET /api/v1/admin/reports/inventory-value — on hand × cost by location or vendor. See $lib/server/admin-api/stock-reports.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { inventoryValueViaApi } from "$lib/server/admin-api/stock-reports";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = adminApi(
  { scope: "inventory:read" },
  async (ctx) => ({ body: await inventoryValueViaApi(ctx.db, ctx.url) }),
);
