/** POST /api/v1/admin/transfers/{id}/status — ship, receive or cancel. See $lib/server/admin-api/stock-ops.ts. */
import { adminApi } from "$lib/server/admin-api/core";
import { transitionTransferViaApi } from "$lib/server/admin-api/stock-ops";
import type { RequestHandler } from "./$types";

export const POST: RequestHandler = (event) =>
  adminApi({ scope: "inventory:write" }, async (ctx) => ({
    body: await transitionTransferViaApi(
      {
        env: ctx.env,
        content: ctx.content,
        platform: ctx.platform,
        apiKey: ctx.key,
      },
      decodeURIComponent(event.params.id),
      ctx.json(),
    ),
  }))(event);
