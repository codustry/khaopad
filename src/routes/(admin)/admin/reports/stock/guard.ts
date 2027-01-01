/**
 * Shared by the stock reports (#368, part 6): admin and super admin,
 * platform ready. The shop gate comes from ../+layout.server.ts for the
 * pages; the CSV endpoints call requirePluginEnabled themselves.
 */
import { error, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";

export function stockReportGuard(
  locals: App.Locals,
  platform: App.Platform | undefined,
) {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "admin")) {
    throw error(403, "Only admins and super admins can access this area.");
  }
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  return { user: locals.user, env };
}
