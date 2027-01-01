/**
 * GET /admin/specs/entries.csv — every spec value on registry entries in
 * the columns the entry spec import reads back (#386). Editor+,
 * read-only. Download it, edit it in a spreadsheet, import it again.
 */
import { error, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { createAttributeService } from "$lib/server/content/attributes";
import { exportEntrySpecValuesCsv } from "$lib/server/shop/spec-csv";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ locals, platform }) => {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "editor")) {
    throw error(
      403,
      "Only editors, admins and super admins can access this area.",
    );
  }
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");

  const day = new Date().toISOString().slice(0, 10);
  const csv = await exportEntrySpecValuesCsv(
    env.DB,
    createAttributeService(env),
  );
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="entry-specs-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
};
