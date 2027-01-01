/** GET /api/v1/admin/reports/low-stock — variants at or below their reorder point. See $lib/server/admin-api/stock-reports.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { lowStockViaApi } from "$lib/server/admin-api/stock-reports";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = adminApi(
  { scope: "inventory:read" },
  async (ctx) => ({ body: await lowStockViaApi(ctx.db, ctx.url) }),
);
