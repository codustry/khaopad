/** POST /api/v1/admin/stock-counts/{id}/apply — set on hand to the counts. See $lib/server/admin-api/stock-ops.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { applyStockCountViaApi } from "$lib/server/admin-api/stock-ops";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await applyStockCountViaApi(
      {
        env: ctx.env,
        content: ctx.content,
        platform: ctx.platform,
        apiKey: ctx.key,
      },
      decodeURIComponent(event.params.id),
      // The body is optional: { "note" }.
      ctx.rawBody.trim() ? ctx.json() : {},
    ),
  }))(event);
