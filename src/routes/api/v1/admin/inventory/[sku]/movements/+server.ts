/** GET /api/v1/admin/inventory/{sku}/movements — stock ledger, newest first. See $lib/server/admin-api/stock-ledger.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { listMovementsViaApi } from "$lib/server/admin-api/stock-ledger";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = (event) =>
  adminApi({ scope: "inventory:read" }, async (ctx) => ({
    body: await listMovementsViaApi(
      ctx.db,
      decodeURIComponent(event.params.sku),
      ctx.url,
    ),
  }))(event);
