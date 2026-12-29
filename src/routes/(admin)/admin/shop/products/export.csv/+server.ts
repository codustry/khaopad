/**
 * GET /admin/shop/products/export.csv — the whole catalogue, one record
 * per variant, in the columns the CSV import reads back (#365).
 * Editor+ like the products list; read-only.
 */
import { error, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { requirePluginEnabled } from "$lib/server/plugins/enabled";
import { exportProductsCsv } from "$lib/server/shop/product-csv";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ locals, platform }) => {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "editor")) {
    throw error(
      403,
      "Only editors, admins and super admins can access this area.",
    );
  }
  // Endpoints don't run layout loads, so the shop gate is repeated here.
  await requirePluginEnabled(locals.content, "shop");
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");

  const day = new Date().toISOString().slice(0, 10);
  return new Response(await exportProductsCsv(env.DB), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="products-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
};
