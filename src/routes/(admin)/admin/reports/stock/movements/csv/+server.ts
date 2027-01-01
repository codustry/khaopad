/**
 * GET /admin/reports/stock/movements/csv — the filtered stock ledger as
 * CSV, same parameters as the page. Streamed a page at a time (see
 * movementCsvStream), capped at MOVEMENT_CSV_MAX rows.
 */
import { requirePluginEnabled } from "$lib/server/plugins/enabled";
import {
  movementCsvStream,
  parseMovementFilters,
  variantIdForSku,
} from "$lib/server/shop/stock-reports";
import { stockReportGuard } from "../../guard";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ locals, platform, url }) => {
  const { env } = stockReportGuard(locals, platform);
  await requirePluginEnabled(locals.content, "shop");
  const parsed = parseMovementFilters(url.searchParams);
  const variantId = parsed.sku
    ? await variantIdForSku(env.DB, parsed.sku)
    : null;
  const f = {
    from: parsed.from,
    to: parsed.to,
    reason: parsed.reason,
    location: parsed.location,
    // An unknown SKU matches nothing, never everything.
    variantId: parsed.sku ? (variantId ?? "\u0000none") : null,
  };
  return new Response(movementCsvStream(env.DB, f, locals.locale ?? "en"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="stock-movements-${f.from}-to-${f.to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
};
