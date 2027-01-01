/** GET /api/v1/admin/reports/stock-movements — the stock ledger, filtered and paged. See $lib/server/admin-api/stock-reports.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { stockMovementsViaApi } from "$lib/server/admin-api/stock-reports";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = adminApi(
  { scope: "inventory:read" },
  async (ctx) => ({ body: await stockMovementsViaApi(ctx.db, ctx.url) }),
);
