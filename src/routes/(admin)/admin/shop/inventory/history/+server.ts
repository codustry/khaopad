/**
 * GET /admin/shop/inventory/history?variant=&location= — the ledger
 * rows behind one inventory row, newest first, for the history drawer.
 * Admin and super admin, like the inventory page.
 */
import { error, json, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { requirePluginEnabled } from "$lib/server/plugins/enabled";
import { loadHistory } from "$lib/server/shop/inventory-admin";
import { DEFAULT_LOCATION_ID } from "$plugins/shop/inventory-movements";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async ({ locals, platform, url }) => {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "admin")) throw error(403, "Forbidden");
  await requirePluginEnabled(locals.content, "shop");
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const variant = url.searchParams.get("variant") ?? "";
  if (!variant) throw error(400, "variant is required");
  const location =
    url.searchParams.get("location")?.slice(0, 64) || DEFAULT_LOCATION_ID;
  return json(
    { rows: await loadHistory(env.DB, variant, location) },
    { headers: { "Cache-Control": "no-store" } },
  );
};
