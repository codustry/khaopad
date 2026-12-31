/**
 * GET /admin/shop/products/specs.csv — every spec value on shop products
 * in the columns the spec import reads back (#194). Editor+, read-only.
 * Download it, edit it in a spreadsheet, import it again.
 */
import { error, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { requirePluginEnabled } from "$lib/server/plugins/enabled";
import { createAttributeService } from "$lib/server/content/attributes";
import { exportSpecValuesCsv } from "$lib/server/shop/spec-csv";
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
  const csv = await exportSpecValuesCsv(env.DB, createAttributeService(env));
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="product-specs-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
};
