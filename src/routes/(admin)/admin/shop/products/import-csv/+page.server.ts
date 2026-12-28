/**
 * /admin/shop/products/import-csv — import products from a CSV (#365).
 *
 * Two steps, never one: `?/preview` parses the file and returns the
 * plan (read-only); `?/apply` takes the same CSV text back, plans it
 * again against the current data and writes that. See
 * $lib/server/shop/product-csv for the rules.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import {
  IMPORT_MAX_BYTES,
  applyProductImport,
  parseProductCsv,
  planProductImport,
  publicPlan,
} from "$lib/server/shop/product-csv";
import { stockOwner } from "$lib/server/connectors/tonbab";
import type { Actions, PageServerLoad } from "./$types";

function guard(user: App.Locals["user"]) {
  if (!user) throw redirect(302, "/admin/login");
  if (!hasRole(user, "editor")) {
    throw error(
      403,
      "Only editors, admins and super admins can access this area.",
    );
  }
  return user;
}

export const load: PageServerLoad = async ({ locals, platform }) => {
  guard(locals.user);
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const owner = await stockOwner(env.DB);
  return { stockOwner: owner?.name ?? null, maxBytes: IMPORT_MAX_BYTES };
};

async function readCsv(fd: FormData): Promise<string | null> {
  const file = fd.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > IMPORT_MAX_BYTES) return null;
    return await file.text();
  }
  const text = fd.get("csv");
  return typeof text === "string" && text.length > 0 ? text : null;
}

export const actions: Actions = {
  preview: async ({ request, locals, platform }) => {
    guard(locals.user);
    const env = platform?.env;
    if (!env) return fail(503, { error: "unavailable" as const });
    const csv = await readCsv(await request.formData());
    if (csv === null) return fail(400, { error: "no_file" as const });
    const parsed = parseProductCsv(csv);
    if (!parsed.ok) return fail(400, { error: parsed.error });
    const plan = await planProductImport(env.DB, parsed.rows);
    return { step: "preview" as const, csv, plan: publicPlan(plan) };
  },

  apply: async ({ request, locals, platform }) => {
    const user = guard(locals.user);
    const env = platform?.env;
    if (!env) return fail(503, { error: "unavailable" as const });
    const csv = await readCsv(await request.formData());
    if (csv === null) return fail(400, { error: "no_file" as const });
    const parsed = parseProductCsv(csv);
    if (!parsed.ok) return fail(400, { error: parsed.error });
    // Planned again: stock or prices may have moved since the preview.
    const plan = await planProductImport(env.DB, parsed.rows);
    const result = await applyProductImport(
      { env, platform, content: locals.content, userId: user.id },
      plan,
    );
    return { step: "done" as const, result };
  },
};
