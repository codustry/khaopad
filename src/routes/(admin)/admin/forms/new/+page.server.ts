import { error, fail, redirect } from "@sveltejs/kit";
import { canManageTaxonomy } from "$lib/server/auth/permissions";
import { logAudit } from "$lib/server/audit";
import { fieldListProblem } from "$lib/server/forms";
import { fieldListError } from "../field-list-error";
import { slugify } from "$lib/utils";
import {
  orderLocales,
  parseLocaleList,
  readLocaleMap,
} from "$lib/i18n/locale-fields";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals }) => {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!canManageTaxonomy(locals.user)) {
    throw error(403, "Editors and above can manage forms.");
  }
  const settings = await locals.content.getSettings();
  // #202 — one thank-you message field per supported locale.
  return {
    locales: orderLocales(
      settings.supportedLocales ?? ["en", "th"],
      settings.defaultLocale,
    ),
  };
};

export const actions: Actions = {
  default: async ({ request, locals, platform }) => {
    if (!locals.user) throw redirect(302, "/admin/login");
    if (!canManageTaxonomy(locals.user)) {
      return fail(403, { error: "Forbidden" });
    }
    const fd = await request.formData();
    const label = String(fd.get("label") ?? "").trim();
    const keyRaw = String(fd.get("key") ?? "").trim();
    const enabled = fd.get("enabled") === "on";
    const fieldsRaw = String(fd.get("fields") ?? "");
    // #202 — one thank-you message per supported locale. A locale the
    // form did not post (e.g. removed from Supported locales) keeps its
    // stored message.
    const settings = await locals.content.getSettings();
    const successMessages =
      readLocaleMap(
        fd,
        "success",
        parseLocaleList([...(settings.supportedLocales ?? []), "en", "th"]),
        undefined,
        { maxLength: 500 },
      ) ?? {};

    const key = slugify(keyRaw || label);
    if (!key || !label) {
      return fail(400, { error: "Key and label are required." });
    }

    let fields: ReturnType<typeof JSON.parse>;
    try {
      fields = JSON.parse(fieldsRaw);
    } catch {
      return fail(400, { error: "Field definitions must be valid JSON." });
    }
    // Name the field and what it lacks, in the admin's language, so an
    // owner whose saved form has a blank label knows what to fix.
    const problem = fieldListProblem(fields);
    if (problem) {
      return fail(400, {
        error: fieldListError(problem, fields),
        fieldIndex: problem.index,
        fieldProblem: problem.problem,
      });
    }

    const existing = await locals.content.getFormByKey(key);
    if (existing) {
      return fail(400, { error: `A form with key "${key}" already exists.` });
    }

    const form = await locals.content.createForm({
      key,
      label,
      fields,
      enabled,
      successMessages,
      createdBy: locals.user.id,
    });
    if (platform?.env?.DB) {
      await logAudit(platform.env.DB, locals.user.id, "form.create", form.id, {
        key: form.key,
        label: form.label,
      });
    }
    throw redirect(303, `/admin/forms/${form.id}`);
  },
};
