/**
 * Shared by the transfer and stock-count screens (#368, part 5): admin
 * and super admin only, and the platform must be ready. The shop layout
 * already 404s when the shop plugin is off.
 */
import { error, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";

export function stockOpsGuard(
  locals: App.Locals,
  platform: App.Platform | undefined,
) {
  const user = locals.user;
  if (!user) throw redirect(302, "/admin/login");
  if (!hasRole(user, "admin")) {
    throw error(403, "Only admins and super admins can move or count stock.");
  }
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  return { user, env };
}

/** Available (on hand − committed) per `variantId:locationId`, for forms. */
export async function availableByLevel(
  d1: D1Database,
): Promise<Record<string, number>> {
  const res = await d1
    .prepare(
      `SELECT i.variant_id AS variantId, l.location_id AS locationId,
              l.on_hand - l.reserved AS available
       FROM shop_inventory_levels l
       JOIN shop_inventory_items i ON i.id = l.item_id AND i.tracked = 1
       JOIN shop_locations sl ON sl.id = l.location_id AND sl.active = 1
       LIMIT 50000`,
    )
    .all<{ variantId: string; locationId: string; available: number }>();
  const out: Record<string, number> = {};
  for (const r of res.results ?? [])
    out[`${r.variantId}:${r.locationId}`] = r.available;
  return out;
}
