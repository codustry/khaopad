/**
 * Shared by the purchasing screens (#368, part 4): admin and super admin
 * only, and the platform must be ready. The shop layout already 404s
 * when the shop plugin is off.
 */
import { error, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";

export function purchasingGuard(
  locals: App.Locals,
  platform: App.Platform | undefined,
) {
  const user = locals.user;
  if (!user) throw redirect(302, "/admin/login");
  if (!hasRole(user, "admin")) {
    throw error(403, "Only admins and super admins can manage purchasing.");
  }
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  return { user, env };
}
