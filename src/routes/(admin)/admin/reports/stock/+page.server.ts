/**
 * /admin/reports/stock — inventory value (#368, part 6): on hand × cost,
 * by location (default) or by vendor (?by=vendor, optionally one
 * ?location=), with totals. Aggregated in SQL:
 * $lib/server/shop/stock-reports.ts (shared with ./csv, the Admin API
 * and MCP).
 */
import { listLocations } from "$plugins/shop/locations";
import {
  buildInventoryValue,
  parseValueGroup,
} from "$lib/server/shop/stock-reports";
import { stockReportGuard } from "./guard";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform, url }) => {
  const { env } = stockReportGuard(locals, platform);
  const by = parseValueGroup(url.searchParams.get("by"));
  const [report, locations] = await Promise.all([
    buildInventoryValue(env.DB, {
      by,
      location: url.searchParams.get("location"),
    }),
    listLocations(env.DB),
  ]);
  return {
    report,
    locations: locations.map((l) => ({ id: l.id, name: l.name })),
  };
};
