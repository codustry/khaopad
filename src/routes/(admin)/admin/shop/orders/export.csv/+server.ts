/**
 * GET /admin/shop/orders/export.csv — every order matching the list's
 * current filters and search (same query string as the page), newest
 * first, capped at ORDER_EXPORT_CAP rows (#365). Read-only.
 *
 * A sibling endpoint because a page load cannot return an attachment.
 */
import { error, redirect } from "@sveltejs/kit";
import { drizzle } from "drizzle-orm/d1";
import { hasRole } from "$lib/server/auth/permissions";
import { requirePluginEnabled } from "$lib/server/plugins/enabled";
import {
  ORDER_EXPORT_CAP,
  listOrderRows,
  parseOrderListQuery,
} from "$lib/server/shop/admin-orders";
import { toCsv } from "$lib/shop/csv";
import { ORDER_CSV_HEADER, orderCsvRecord } from "$lib/shop/order-csv";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ locals, platform, url }) => {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "admin")) {
    throw error(403, "Only admins and super admins can access this area.");
  }
  // Endpoints don't run layout loads, so the shop gate is repeated here.
  await requirePluginEnabled(locals.content, "shop");
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");

  const rows = await listOrderRows(
    drizzle(env.DB),
    parseOrderListQuery(url.searchParams),
    { limit: ORDER_EXPORT_CAP, offset: 0 },
  );
  const day = new Date().toISOString().slice(0, 10);
  return new Response(toCsv(ORDER_CSV_HEADER, rows.map(orderCsvRecord)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="orders-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
};
