/**
 * /admin/settings/locations — where stock sits (#368, part 3).
 *
 * Admin and super admin, shop plugin on. One location is the default:
 * checkout reserves stock there, and new products start their stock
 * there. A location that ever held stock is switched off, not deleted,
 * so its history keeps a name. Read-only while Tonbab owns stock.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { stockOwner } from "$lib/server/connectors/tonbab";
import { requirePluginEnabled } from "$lib/server/plugins/enabled";
import {
  listLocationSummaries,
  makeDefaultLocation,
  removeLocation,
  saveLocation,
} from "$lib/server/shop/locations-admin";
import type { Actions, PageServerLoad } from "./$types";

function guard(user: App.Locals["user"]) {
  if (!user) throw redirect(302, "/admin/login");
  if (!hasRole(user, "admin")) {
    throw error(403, "Only admins and super admins can manage locations.");
  }
  return user;
}

export const load: PageServerLoad = async ({ locals, platform }) => {
  guard(locals.user);
  await requirePluginEnabled(locals.content, "shop");
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const [locations, owner] = await Promise.all([
    listLocationSummaries(env.DB),
    stockOwner(env.DB),
  ]);
  return { locations, stockOwner: owner?.name ?? null };
};

async function context(locals: App.Locals, platform: App.Platform | undefined) {
  const user = guard(locals.user);
  await requirePluginEnabled(locals.content, "shop");
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  return { d1: env.DB, actorId: user.id, via: "admin" };
}

export const actions: Actions = {
  save: async ({ request, locals, platform }) => {
    const deps = await context(locals, platform);
    const fd = await request.formData();
    const id = String(fd.get("id") ?? "") || null;
    const raw: Record<string, unknown> = {};
    for (const k of [
      "name",
      "line1",
      "line2",
      "district",
      "province",
      "postcode",
      "country",
      "phone",
    ]) {
      raw[k] = fd.get(k);
    }
    // Unchecked checkboxes post nothing: read them as false.
    raw.active = fd.get("active") === "on";
    raw.fulfilsOnline = fd.get("fulfilsOnline") === "on";
    raw.isDefault = fd.get("isDefault") === "on";
    const res = await saveLocation(deps, id, raw);
    if (!res.ok) return fail(400, { error: res.error });
    return { success: true, created: res.created };
  },
  makeDefault: async ({ request, locals, platform }) => {
    const deps = await context(locals, platform);
    const id = String((await request.formData()).get("id") ?? "");
    const res = await makeDefaultLocation(deps, id);
    if (!res.ok) return fail(400, { error: res.error });
    return { success: true };
  },
  remove: async ({ request, locals, platform }) => {
    const deps = await context(locals, platform);
    const id = String((await request.formData()).get("id") ?? "");
    const res = await removeLocation(deps, id);
    if (!res.ok) return fail(400, { error: res.error });
    return { success: true };
  },
};
