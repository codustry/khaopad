/**
 * /admin/specs/import — import spec values for registry entries from a
 * CSV (#386), matched by collection API id + entry slug. Two steps, never one: `?/preview` parses the file and returns
 * the plan (read-only); `?/apply` takes the same CSV text back, plans it
 * again against the current data and writes that. Rules live in
 * $lib/server/shop/spec-csv.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { getLocale } from "$lib/paraglide/runtime";
import { createAttributeService } from "$lib/server/content/attributes";
import {
  ENTRY_SPEC_CSV_HEADER,
  SPEC_IMPORT_MAX_BYTES,
  SPEC_IMPORT_MAX_ROWS,
  applySpecImport,
  parseSpecCsv,
  planSpecImport,
  publicSpecPlan,
} from "$lib/server/shop/spec-csv";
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
  const attributes = await createAttributeService(env)
    .listAttributes()
    .catch(() => []);
  return {
    header: ENTRY_SPEC_CSV_HEADER.join(","),
    maxRows: SPEC_IMPORT_MAX_ROWS,
    attributeCount: attributes.length,
  };
};

async function readCsv(fd: FormData): Promise<string | null> {
  const file = fd.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > SPEC_IMPORT_MAX_BYTES) return null;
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
    const parsed = parseSpecCsv(csv, "entry");
    if (!parsed.ok) return fail(400, { error: parsed.error });
    const plan = await planSpecImport(
      env.DB,
      createAttributeService(env),
      parsed.rows,
      getLocale(),
      "entry",
    );
    return { step: "preview" as const, csv, plan: publicSpecPlan(plan) };
  },

  apply: async ({ request, locals, platform }) => {
    const user = guard(locals.user);
    const env = platform?.env;
    if (!env) return fail(503, { error: "unavailable" as const });
    const csv = await readCsv(await request.formData());
    if (csv === null) return fail(400, { error: "no_file" as const });
    const parsed = parseSpecCsv(csv, "entry");
    if (!parsed.ok) return fail(400, { error: parsed.error });
    const service = createAttributeService(env);
    // Planned again: values may have changed since the preview.
    const plan = await planSpecImport(
      env.DB,
      service,
      parsed.rows,
      getLocale(),
      "entry",
    );
    const result = await applySpecImport(env.DB, service, plan, user.id);
    return { step: "done" as const, result };
  },
};
