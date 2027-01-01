/** GET / PUT /api/v1/admin/settings/cost-method — how receiving a PO updates cost. See $lib/server/admin-api/stock-reports.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  getCostMethodViaApi,
  setCostMethodViaApi,
} from "$lib/server/admin-api/stock-reports";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = adminApi(
  { scope: "inventory:read" },
  async (ctx) => ({ body: await getCostMethodViaApi(ctx.db) }),
);

export const PUT: RequestHandler = adminApi(
  { scope: "inventory:write" },
  async (ctx) => ({
    body: await setCostMethodViaApi(ctx.db, ctx.key, ctx.json()),
  }),
);
