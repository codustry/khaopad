/** GET / POST /api/v1/admin/suppliers. See $lib/server/admin-api/purchasing.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import {
  createSupplierViaApi,
  listSuppliersViaApi,
} from "$lib/server/admin-api/purchasing";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = (event) =>
  adminApi({ scope: "inventory:read" }, async (ctx) => ({
    body: await listSuppliersViaApi(ctx.db),
  }))(event);

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    status: 201,
    body: await createSupplierViaApi(ctx.db, ctx.key, ctx.json()),
  }))(event);
