/**
 * /admin/shop/transfers/[id] — one transfer (#368, part 5).
 *
 * A draft is edited in place and then shipped: stock leaves the source
 * as `transfer_out` movements. In transit it is received at the
 * destination (`transfer_in`), or cancelled, which puts it back at the
 * source. Each step is one batch. Read-only while Tonbab owns stock.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { stockOwner } from "$lib/server/connectors/tonbab";
import {
  moveTransfer,
  removeTransfer,
  saveTransfer,
} from "$lib/server/shop/stock-ops-admin";
import { stockOpsGuard } from "$lib/server/shop/stock-ops-guard";
import { getTransfer, TRANSFER_TRANSITIONS } from "$plugins/shop/transfers";
import { readTransferForm, transferFormData } from "../form-data";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform, params }) => {
  const { env } = stockOpsGuard(locals, platform);
  const transfer = await getTransfer(env.DB, params.id);
  if (!transfer) throw error(404, "Transfer not found");
  const [owner, form] = await Promise.all([
    stockOwner(env.DB),
    transfer.status === "draft"
      ? transferFormData(env.DB, locals.locale ?? "en")
      : null,
  ]);
  return {
    transfer,
    transitions: TRANSFER_TRANSITIONS[transfer.status],
    stockOwner: owner?.name ?? null,
    form,
  };
};

function fails(error: string, lines?: string[]) {
  return fail(error === "managed" ? 409 : 400, { error, lines });
}

export const actions: Actions = {
  save: async ({ request, locals, platform, params }) => {
    const { user, env } = stockOpsGuard(locals, platform);
    const raw = readTransferForm(await request.formData());
    if (raw.lines === null) return fails("bad_line");
    const res = await saveTransfer(
      { d1: env.DB, actorId: user.id, via: "admin" },
      params.id,
      raw,
    );
    if (!res.ok) return fails(res.error);
    return { success: true };
  },
  details: async ({ request, locals, platform, params }) => {
    const { user, env } = stockOpsGuard(locals, platform);
    const fd = await request.formData();
    const t = await getTransfer(env.DB, params.id);
    if (!t) return fails("not_found");
    const res = await saveTransfer(
      { d1: env.DB, actorId: user.id, via: "admin" },
      params.id,
      {
        fromLocationId: t.fromLocationId,
        toLocationId: t.toLocationId,
        reference: fd.get("reference"),
        notes: fd.get("notes"),
        lines: t.lines.map((l) => ({ variantId: l.variantId, qty: l.qty })),
      },
    );
    if (!res.ok) return fails(res.error);
    return { success: true };
  },
  transition: async ({ request, locals, platform, params }) => {
    const { user, env } = stockOpsGuard(locals, platform);
    const fd = await request.formData();
    const to = String(fd.get("to") ?? "");
    if (to !== "in_transit" && to !== "received" && to !== "cancelled")
      return fails("bad_transition");
    const res = await moveTransfer(
      {
        d1: env.DB,
        actorId: user.id,
        via: "admin",
        env,
        platform,
        content: locals.content,
      },
      params.id,
      to,
      String(fd.get("note") ?? "").trim() || null,
    );
    if (!res.ok) return fails(res.error, res.lines);
    return { success: true, status: res.transfer.status, units: res.units };
  },
  remove: async ({ locals, platform, params }) => {
    const { user, env } = stockOpsGuard(locals, platform);
    const res = await removeTransfer(
      { d1: env.DB, actorId: user.id, via: "admin" },
      params.id,
    );
    if (!res.ok) return fails(res.error);
    throw redirect(303, "/admin/shop/transfers");
  },
};
