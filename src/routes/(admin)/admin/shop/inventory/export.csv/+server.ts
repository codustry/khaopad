/**
 * GET /admin/shop/inventory/export.csv — the inventory table as CSV,
 * with the same filters as the page. The stock import reads `sku`,
 * `on_hand`, `location`, `reorder_point` and `reorder_qty` back. Admin
 * and super admin; read-only.
 */
import { error, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { requirePluginEnabled } from "$lib/server/plugins/enabled";
import {
  filterInventoryRows,
  inventoryCsv,
  loadInventoryRows,
  parseInventoryQuery,
} from "$lib/server/shop/inventory-admin";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ locals, platform, url }) => {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "admin")) throw error(403, "Forbidden");
  await requirePluginEnabled(locals.content, "shop");
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const rows = filterInventoryRows(
    await loadInventoryRows(env.DB, locals.locale ?? "en"),
    parseInventoryQuery(url.searchParams),
  );
  const day = new Date().toISOString().slice(0, 10);
  return new Response(inventoryCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="inventory-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
};
