/**
 * /admin/shop/stock-counts/[id] — one stock count (#368, part 5).
 * While counting, people save counted quantities (only the lines they
 * changed, so two phones can count different shelves). Review shows the
 * difference against on hand now; apply sets on hand to the counts as
 * `count` movements in one batch. Read-only while Tonbab owns stock.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { stockOwner } from "$lib/server/connectors/tonbab";
import {
  applyCount,
  cancelCount,
  readCountEntries,
  removeCount,
  saveCounts,
} from "$lib/server/shop/stock-ops-admin";
import { stockOpsGuard } from "$lib/server/shop/stock-ops-guard";
import { getStockCount } from "$plugins/shop/stock-counts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform, params }) => {
  const { env } = stockOpsGuard(locals, platform);
  const count = await getStockCount(env.DB, params.id);
  if (!count) throw error(404, "Stock count not found");
  const owner = await stockOwner(env.DB);
  return { count, stockOwner: owner?.name ?? null };
};

function fails(error: string) {
  return fail(error === "managed" ? 409 : 400, { error });
}

export const actions: Actions = {
  save: async ({ request, locals, platform, params }) => {
    const { user, env } = stockOpsGuard(locals, platform);
    const fd = await request.formData();
    let raw: unknown;
    try {
      raw = JSON.parse(String(fd.get("entries") ?? "[]"));
    } catch {
      return fails("bad_line");
    }
    const entries = readCountEntries(raw);
    if (!entries) return fails("bad_line");
    const notes = fd.has("notes")
      ? String(fd.get("notes") ?? "").trim()
      : undefined;
    const res = await saveCounts(
      { d1: env.DB, actorId: user.id, via: "admin" },
      params.id,
      entries,
      notes === undefined ? undefined : notes || null,
    );
    if (!res.ok) return fails(res.error);
    return { success: true, saved: entries.length };
  },
  apply: async ({ request, locals, platform, params }) => {
    const { user, env } = stockOpsGuard(locals, platform);
    const fd = await request.formData();
    const res = await applyCount(
      {
        d1: env.DB,
        actorId: user.id,
        via: "admin",
        env,
        platform,
        content: locals.content,
      },
      params.id,
      String(fd.get("note") ?? "").trim() || null,
    );
    if (!res.ok) return fails(res.error);
    return { success: true, changed: res.changed, units: res.units };
  },
  cancel: async ({ locals, platform, params }) => {
    const { user, env } = stockOpsGuard(locals, platform);
    const res = await cancelCount(
      { d1: env.DB, actorId: user.id, via: "admin" },
      params.id,
    );
    if (!res.ok) return fails(res.error);
    return { success: true };
  },
  remove: async ({ locals, platform, params }) => {
    const { user, env } = stockOpsGuard(locals, platform);
    const res = await removeCount(
      { d1: env.DB, actorId: user.id, via: "admin" },
      params.id,
    );
    if (!res.ok) return fails(res.error);
    throw redirect(303, "/admin/shop/stock-counts");
  },
};
