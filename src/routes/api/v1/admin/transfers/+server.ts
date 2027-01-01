/** GET / POST /api/v1/admin/transfers. See $lib/server/admin-api/stock-ops.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  createTransferViaApi,
  listTransfersViaApi,
} from "$lib/server/admin-api/stock-ops";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = (event) =>
  adminApi({ scope: "inventory:read" }, async (ctx) => ({
    body: await listTransfersViaApi(ctx.db, event.url),
  }))(event);

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    status: 201,
    body: await createTransferViaApi(ctx.db, ctx.key, ctx.json()),
  }))(event);
