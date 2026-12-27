import { dbErrorMessage } from "$lib/db-error";
import { error, redirect } from "@sveltejs/kit";
import {
  claimFirstSuperAdmin,
  discardBootstrapUser,
  hasAnySuperAdmin,
} from "$lib/server/auth/bootstrap";
import { createAuth, authEnvFrom } from "$lib/server/auth";
import { logAudit } from "$lib/server/audit";
import {
  SITE_TYPE_FIELD,
  parseSiteType,
  pluginsForSiteType,
  type SiteType,
} from "$lib/plugins/site-type";
import type { PageServerLoad, Actions } from "./$types";

export const load: PageServerLoad = async ({ locals, platform }) => {
  if (!locals.platformReady || !platform?.env) {
    throw error(503, "Platform not configured");
  }
  if (await hasAnySuperAdmin(platform.env.DB)) {
    // Already bootstrapped — lock the route.
    throw error(403, "Sign-up is closed. Ask an admin to invite you.");
  }
  return {};
};

export const actions: Actions = {
  default: async ({ request, platform, locals }) => {
    if (!platform?.env) {
      throw error(503, "Platform not configured");
    }
    if (await hasAnySuperAdmin(platform.env.DB)) {
      throw error(403, "Sign-up is closed.");
    }

    const form = await request.formData();
    const name = String(form.get("name") ?? "").trim();
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    // 5.2: "Website" or "Online store". Only switches the optional shop
    // plugin on or off; see $lib/plugins/site-type.
    const siteType = parseSiteType(form.get(SITE_TYPE_FIELD));

    if (!name || !email || password.length < 8) {
      return {
        ok: false,
        siteType,
        error:
          "Name, email, and a password of at least 8 characters are required.",
      };
    }

    const auth = createAuth(platform.env.DB, authEnvFrom(platform.env));

    // Better Auth creates the user + credential row in one batched call.
    // Pass `headers` so the auto-sign-in path has request context for the
    // session cookie write.
    let result;
    try {
      result = await auth.api.signUpEmail({
        body: { name, email, password },
        headers: request.headers,
        asResponse: false,
      });
    } catch (err) {
      return {
        ok: false,
        siteType,
        error: err instanceof Error ? dbErrorMessage(err) : "Sign-up failed",
      };
    }

    const userId = (result as { user?: { id?: string } } | undefined)?.user?.id;
    if (!userId) {
      return { ok: false, siteType, error: "Sign-up returned no user" };
    }

    // Promote to super_admin because this is the very first account —
    // atomically. The hasAnySuperAdmin() check above is only a fast path:
    // concurrent submissions all pass it while their passwords hash. The
    // conditional UPDATE lets exactly one of them win; the others' fresh
    // accounts (created with the least-privilege default role) are
    // removed so the email is free again.
    const won = await claimFirstSuperAdmin(platform.env.DB, userId);
    if (!won) {
      await discardBootstrapUser(platform.env.DB, userId);
      throw error(403, "Sign-up is closed.");
    }

    await applySiteType(locals.content, platform.env.DB, userId, siteType);

    throw redirect(302, "/admin/login?bootstrapped=1");
  },
};

/**
 * Apply the first-run site-type choice to `enabledPlugins`.
 *
 * Writes only when the choice changes the stored set: "Website" on a
 * fresh install (shop already off) writes nothing. Never fails the
 * sign-up: the account exists by now, and the owner can still switch
 * the shop in Settings → Features if this write did not land.
 */
async function applySiteType(
  content: App.Locals["content"],
  db: D1Database,
  userId: string,
  siteType: SiteType,
): Promise<void> {
  try {
    const settings = await content.getSettings();
    const next = pluginsForSiteType(settings.enabledPlugins, siteType);
    if (!next) return;
    await content.updateSettings({ enabledPlugins: next });
    await logAudit(db, userId, "settings.update", "site", {
      enabledPlugins: next,
      siteType,
    });
  } catch (err) {
    console.error("[signup] could not apply the site type", err);
  }
}
