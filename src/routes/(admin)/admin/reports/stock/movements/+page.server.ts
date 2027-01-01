/**
 * /admin/reports/stock/movements — the stock ledger as a report (#368,
 * part 6): every movement in a date range (Bangkok days, default the
 * last 30), filtered by reason, location and SKU, newest first, with a
 * by-reason summary. Paged in SQL with a keyset cursor (?page=); never
 * loads the whole ledger. Logic: $lib/server/shop/stock-reports.ts.
 */
import { listLocations } from "$plugins/shop/locations";
import { MOVEMENT_REASONS } from "$plugins/shop/inventory-movements";
import {
  listMovementReport,
  movementSummary,
  parseMovementFilters,
  variantIdForSku,
  type MovementFilters,
} from "$lib/server/shop/stock-reports";
import { stockReportGuard } from "../guard";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform, url }) => {
  const { env } = stockReportGuard(locals, platform);
  const parsed = parseMovementFilters(url.searchParams);
  const variantId = parsed.sku
    ? await variantIdForSku(env.DB, parsed.sku)
    : null;
  const locations = await listLocations(env.DB);
  const base = {
    filters: parsed,
    reasons: MOVEMENT_REASONS,
    locations: locations.map((l) => ({ id: l.id, name: l.name })),
  };
  // A SKU no variant has: say so instead of listing everything.
  if (parsed.sku && !variantId) {
    return {
      ...base,
      unknownSku: true,
      rows: [],
      nextCursor: null,
      summary: { rows: [], totals: { movements: 0, unitsIn: 0, unitsOut: 0 } },
    };
  }
  const f: MovementFilters = {
    from: parsed.from,
    to: parsed.to,
    reason: parsed.reason,
    location: parsed.location,
    variantId: variantId ?? null,
  };
  const [page, summary] = await Promise.all([
    listMovementReport(env.DB, f, {
      locale: locals.locale ?? "en",
      // The keyset cursor rides in ?page= so the table's filter, search
      // and tab changes (which drop ?page=) start again from the newest.
      cursor: url.searchParams.get("page"),
    }),
    movementSummary(env.DB, f),
  ]);
  return {
    ...base,
    unknownSku: false,
    rows: page.rows,
    nextCursor: page.nextCursor,
    summary,
  };
};
