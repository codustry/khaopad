import { dbErrorMessage } from "$lib/db-error";
/**
 * /admin/content/[collection] — field schema + entry list — Phase 4.
 *
 * Two jobs on one screen: define the type's fields, and list its
 * entries. Kept together because they're the same mental task early on
 * ("what is a Product, and what Products exist?").
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { logAudit } from "$lib/server/audit";
import { drizzle } from "drizzle-orm/d1";
import { createRegistryQuery } from "$lib/server/content/registry";
import {
  FIELD_TYPES,
  type FieldType,
} from "$lib/server/content/registry/schema";
import {
  ENTRY_STATUSES,
  listEntries,
  normaliseQuery,
  rebuildDisplayIndex,
  type EntryStatus,
} from "$lib/server/content/registry/entry-list";
import { parsePage } from "$lib/pagination";
import { RegistryError } from "$lib/server/content/registry/types";
import { createAttributeService } from "$lib/server/content/attributes";
import { getLocale } from "$lib/paraglide/runtime";
import * as m from "$lib/paraglide/messages";
import type { Actions, PageServerLoad } from "./$types";

/** Entries per page. */
const ENTRY_PAGE_SIZE = 50;

export const load: PageServerLoad = async ({
  params,
  locals,
  platform,
  url,
}) => {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "editor")) {
    throw error(
      403,
      "Only editors, admins and super admins can access this area.",
    );
  }
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");

  const registry = createRegistryQuery(env);
  const collection = await registry.service.getCollection(params.collection);
  if (!collection)
    throw error(404, `Unknown content type "${params.collection}"`);

  // Search, status tab and page live in the URL (?q=&status=&page=), so
  // a filtered view is linkable. All reads stay on indexes; see
  // entry-list.ts for the query shapes.
  const statusParam = url.searchParams.get("status");
  const status = (ENTRY_STATUSES as readonly string[]).includes(
    statusParam ?? "",
  )
    ? (statusParam as EntryStatus)
    : null;
  const query = normaliseQuery(url.searchParams.get("q"));
  const page = parsePage(url.searchParams.get("page"));
  const supported = (env.SUPPORTED_LOCALES ?? "en,th")
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean);
  const list = await listEntries(drizzle(env.DB), {
    collectionId: collection.id,
    fields: collection.fields,
    query,
    status,
    page,
    pageSize: ENTRY_PAGE_SIZE,
    locale: getLocale(),
    defaultLocale: env.DEFAULT_LOCALE ?? supported[0] ?? "en",
  });

  // Only admins may change the schema; editors manage entries. Surfaced
  // to the UI so it can hide the field form rather than letting an
  // editor submit something the action will reject.
  const canEditSchema = hasRole(locals.user, "admin");

  // Spec family declaration (#194): which attribute set this type's
  // entries list in their spec panel.
  const locale = getLocale();
  const specFamilies = (await createAttributeService(env).listFamilies()).map(
    (f) => {
      let label = f.key;
      try {
        const labels = f.labelsJson
          ? (JSON.parse(f.labelsJson) as Record<string, string>)
          : {};
        label = labels[locale] || labels.en || f.key;
      } catch {
        // Malformed labels fall back to the key.
      }
      return { key: f.key, label };
    },
  );

  return {
    collection: {
      apiId: collection.apiId,
      kind: collection.kind,
      localized: collection.localized,
      system: collection.system,
      attributeFamilyKey: collection.attributeFamilyKey,
      fields: collection.fields.map((f) => ({
        id: f.id,
        apiId: f.apiId,
        type: f.type,
        required: f.required,
        localized: f.localized,
        unique: f.unique,
        promoted: f.promoted,
        position: f.position,
        configJson: f.configJson,
      })),
    },
    entries: list.rows,
    entryTotal: list.total,
    entryCounts: list.counts,
    displayField: list.displayField,
    entryQuery: query,
    entryPage: page,
    specFamilies,
    entryPageSize: ENTRY_PAGE_SIZE,
    fieldTypes: FIELD_TYPES,
    canEditSchema,
    /** Targets a relation/component field can point at. */
    collectionChoices: (await registry.service.listCollections()).map((c) => ({
      apiId: c.apiId,
      kind: c.kind,
    })),
  };
};

export const actions: Actions = {
  addField: async ({ params, request, locals, platform }) => {
    if (!locals.user) throw redirect(302, "/admin/login");
    if (!hasRole(locals.user, "admin"))
      return fail(403, { error: "Forbidden" });
    const env = platform?.env;
    if (!env) return fail(503, { error: "Platform not ready" });

    const fd = await request.formData();
    const apiId = String(fd.get("apiId") ?? "").trim();
    const type = String(fd.get("type") ?? "") as FieldType;
    if (!FIELD_TYPES.includes(type)) {
      return fail(400, { error: `Unknown field type "${type}"` });
    }

    // Per-type config is assembled here rather than accepting raw JSON
    // from the form — a hand-written configJson is the easiest way to
    // create a field the reader can't interpret.
    let config: Record<string, unknown> = {};
    if (type === "enum") {
      const options = String(fd.get("options") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      config = { options };
    } else if (type === "relation") {
      config = {
        target: String(fd.get("target") ?? "").trim(),
        cardinality: fd.get("cardinality") === "many" ? "many" : "one",
      };
    } else if (type === "component") {
      config = {
        allowed: String(fd.get("allowed") ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        cardinality: fd.get("cardinality") === "one" ? "one" : "many",
      };
    } else if (type === "media") {
      config = {
        cardinality: fd.get("cardinality") === "many" ? "many" : "one",
      };
    }

    try {
      const registry = createRegistryQuery(env);
      const field = await registry.service.addField(params.collection, {
        apiId,
        type,
        required: fd.get("required") === "true",
        localized: fd.get("localized") === "true",
        unique: fd.get("unique") === "true",
        promoted: fd.get("promoted") === "true",
        config,
        position: Number(fd.get("position") ?? 0) || 0,
      });
      await logAudit(env.DB, locals.user.id, "collection.update", field.id, {
        collection: params.collection,
        addedField: apiId,
        type,
      });
      return { success: true, message: `Added field "${apiId}"` };
    } catch (err) {
      return fail(400, {
        error:
          err instanceof RegistryError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Failed to add field",
      });
    }
  },

  /**
   * Declare the spec family this type's entries carry (#194). Empty
   * clears it. Admin-only: like a field, it shapes every entry's editor.
   */
  setSpecFamily: async ({ params, request, locals, platform }) => {
    if (!locals.user) throw redirect(302, "/admin/login");
    if (!hasRole(locals.user, "admin"))
      return fail(403, { error: "Forbidden" });
    const env = platform?.env;
    if (!env) return fail(503, { error: "Platform not ready" });

    const fd = await request.formData();
    const familyKey = String(fd.get("familyKey") ?? "").trim() || null;
    if (
      familyKey &&
      !(await createAttributeService(env).getFamily(familyKey))
    ) {
      return fail(400, {
        error: m.admin_content_spec_family_unknown({ family: familyKey }),
      });
    }
    try {
      const registry = createRegistryQuery(env);
      await registry.service.setAttributeFamily(params.collection, familyKey);
      await logAudit(
        env.DB,
        locals.user.id,
        "collection.update",
        params.collection,
        { attributeFamily: familyKey },
      );
      return {
        success: true,
        message: m.admin_content_spec_family_saved(),
      };
    } catch (err) {
      return fail(400, {
        error:
          err instanceof Error
            ? dbErrorMessage(err)
            : "Failed to set the spec family",
      });
    }
  },

  removeField: async ({ params, request, locals, platform }) => {
    if (!locals.user) throw redirect(302, "/admin/login");
    if (!hasRole(locals.user, "admin"))
      return fail(403, { error: "Forbidden" });
    const env = platform?.env;
    if (!env) return fail(503, { error: "Platform not ready" });

    const fd = await request.formData();
    const apiId = String(fd.get("apiId") ?? "").trim();
    if (!apiId) return fail(400, { error: "Missing field apiId" });

    try {
      const registry = createRegistryQuery(env);
      await registry.service.removeField(params.collection, apiId);
      await logAudit(env.DB, locals.user.id, "collection.update", apiId, {
        collection: params.collection,
        removedField: apiId,
      });
      // Values stay in each entry's document (see removeField) — say so,
      // because "deleted" would imply the content is gone.
      return {
        success: true,
        message: `Removed "${apiId}" from the schema. Stored values are kept and reappear if you re-add it.`,
      };
    } catch (err) {
      return fail(400, {
        error:
          err instanceof Error ? dbErrorMessage(err) : "Failed to remove field",
      });
    }
  },

  /**
   * Fill in the search index for this type's display field. Entries
   * saved in the admin are indexed on save; entries loaded by an import
   * script may not be, so search can't find them by title until this
   * runs. One pass over the collection, on demand.
   */
  rebuildSearchIndex: async ({ params, locals, platform }) => {
    if (!locals.user) throw redirect(302, "/admin/login");
    if (!hasRole(locals.user, "editor"))
      return fail(403, { error: "Forbidden" });
    const env = platform?.env;
    if (!env) return fail(503, { error: "Platform not ready" });
    try {
      const registry = createRegistryQuery(env);
      const collection = await registry.service.getCollection(
        params.collection,
      );
      if (!collection) return fail(404, { error: "Unknown content type" });
      const count = await rebuildDisplayIndex(
        drizzle(env.DB),
        collection.id,
        collection.fields,
      );
      await logAudit(
        env.DB,
        locals.user.id,
        "collection.update",
        params.collection,
        { rebuiltSearchIndex: count },
      );
      return {
        success: true,
        message: m.admin_entries_reindex_done({ count }),
      };
    } catch (err) {
      return fail(400, {
        error:
          err instanceof Error
            ? dbErrorMessage(err)
            : "Failed to rebuild the search index",
      });
    }
  },

  deleteEntry: async ({ request, locals, platform }) => {
    if (!locals.user) throw redirect(302, "/admin/login");
    if (!hasRole(locals.user, "editor"))
      return fail(403, { error: "Forbidden" });
    const env = platform?.env;
    if (!env) return fail(503, { error: "Platform not ready" });

    const fd = await request.formData();
    const id = String(fd.get("id") ?? "").trim();
    if (!id) return fail(400, { error: "Missing entry id" });

    try {
      const registry = createRegistryQuery(env);
      await registry.service.deleteEntry(id);
      await logAudit(env.DB, locals.user.id, "entry.delete", id, {});
      return { success: true, message: "Entry deleted" };
    } catch (err) {
      return fail(400, {
        error:
          err instanceof Error ? dbErrorMessage(err) : "Failed to delete entry",
      });
    }
  },
};
