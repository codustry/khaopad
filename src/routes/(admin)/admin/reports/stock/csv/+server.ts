/**
 * GET /admin/reports/stock/csv — the inventory value report as CSV, same
 * parameters as the page. Endpoints don't run layout loads, so the admin
 * and shop guards are repeated here.
 */
import { requirePluginEnabled } from "$lib/server/plugins/enabled";
import {
  buildInventoryValue,
  inventoryValueCsv,
  parseValueGroup,
} from "$lib/server/shop/stock-reports";
import { stockReportGuard } from "../guard";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ locals, platform, url }) => {
  const { env } = stockReportGuard(locals, platform);
  await requirePluginEnabled(locals.content, "shop");
  const report = await buildInventoryValue(env.DB, {
    by: parseValueGroup(url.searchParams.get("by")),
    location: url.searchParams.get("location"),
  });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(inventoryValueCsv(report), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="inventory-value-${report.by}-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
};
