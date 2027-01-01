/**
 * /admin/shop/inventory/import — set stock from a CSV (#368, part 2).
 *
 * Two steps, never one (same as the product CSV): `?/preview` is the
 * dry run and returns the diff; `?/apply` takes the same CSV back, plans
 * it again against current stock and writes each change as a `count`
 * movement. Optional reorder_point / reorder_qty columns (#368 part 6)
 * set each variant's reorder settings. Admin and super admin.
 */
import { listLocations } from "$plugins/shop/locations";
import { error, fail, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { stockOwner } from "$lib/server/connectors/tonbab";
import {
  LOW_STOCK_THRESHOLD,
  STOCK_CSV_MAX_BYTES,
  applyStockImport,
  parseStockCsv,
  planStockImport,
} from "$lib/server/shop/inventory-admin";
import type { Actions, PageServerLoad } from "./$types";

function guard(user: App.Locals["user"]) {
  if (!user) throw redirect(302, "/admin/login");
  if (!hasRole(user, "admin")) {
    throw error(403, "Only admins and super admins can manage stock.");
  }
  return user;
}

export const load: PageServerLoad = async ({ locals, platform }) => {
  guard(locals.user);
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const [owner, locations] = await Promise.all([
    stockOwner(env.DB),
    listLocations(env.DB),
  ]);
  return {
    stockOwner: owner?.name ?? null,
    maxBytes: STOCK_CSV_MAX_BYTES,
    lowStockThreshold: LOW_STOCK_THRESHOLD,
    locations: locations.map((l) => ({ id: l.id, name: l.name })),
  };
};

async function readCsv(fd: FormData): Promise<string | null | "too_large"> {
  const file = fd.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > STOCK_CSV_MAX_BYTES) return "too_large";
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
    if (csv === "too_large") return fail(400, { error: "too_large" as const });
    const parsed = parseStockCsv(csv);
    if (!parsed.ok) return fail(400, { error: parsed.error });
    const plan = await planStockImport(
      env.DB,
      locals.locale ?? "en",
      parsed.rows,
    );
    return { step: "preview" as const, csv, plan };
  },

  apply: async ({ request, locals, platform }) => {
    const user = guard(locals.user);
    const env = platform?.env;
    if (!env) return fail(503, { error: "unavailable" as const });
    const csv = await readCsv(await request.formData());
    if (csv === null) return fail(400, { error: "no_file" as const });
    if (csv === "too_large") return fail(400, { error: "too_large" as const });
    const parsed = parseStockCsv(csv);
    if (!parsed.ok) return fail(400, { error: parsed.error });
    // Planned again: stock may have moved since the preview.
    const plan = await planStockImport(
      env.DB,
      locals.locale ?? "en",
      parsed.rows,
    );
    const result = await applyStockImport(
      {
        env,
        platform,
        content: locals.content,
        actorId: user.id,
        via: "csv_import",
      },
      plan,
    );
    return { step: "done" as const, result };
  },
};
