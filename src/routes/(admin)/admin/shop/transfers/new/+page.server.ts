/**
 * /admin/shop/transfers/new — start a transfer as a draft (#368,
 * part 5). `?from=` / `?to=` preselect locations; `?lines=variantId:qty,…`
 * prefills lines.
 */
import { fail, redirect } from "@sveltejs/kit";
import { stockOwner } from "$lib/server/connectors/tonbab";
import { saveTransfer } from "$lib/server/shop/stock-ops-admin";
import { stockOpsGuard } from "$lib/server/shop/stock-ops-guard";
import { readTransferForm, transferFormData } from "../form-data";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform, url }) => {
  const { env } = stockOpsGuard(locals, platform);
  const owner = await stockOwner(env.DB);
  if (owner) throw redirect(303, "/admin/shop/transfers");
  const form = await transferFormData(env.DB, locals.locale ?? "en");
  if (form.locations.length < 2) throw redirect(303, "/admin/shop/transfers");
  const has = (id: string | null) =>
    id && form.locations.some((l) => l.id === id) ? id : null;
  const from =
    has(url.searchParams.get("from")) ??
    form.locations.find((l) => l.isDefault)?.id ??
    form.locations[0].id;
  const to =
    has(url.searchParams.get("to")) ??
    form.locations.find((l) => l.id !== from)!.id;
  const known = new Set(form.variants.map((v) => v.id));
  const lines: Array<{ variantId: string; qty: number }> = [];
  for (const part of (url.searchParams.get("lines") ?? "")
    .split(",")
    .slice(0, 200)) {
    const [id, q] = part.split(":");
    if (!known.has(id) || lines.some((l) => l.variantId === id)) continue;
    const qty = Number(q);
    lines.push({
      variantId: id,
      qty: Number.isInteger(qty) && qty > 0 ? qty : 1,
    });
  }
  return {
    ...form,
    initial: {
      fromLocationId: from,
      toLocationId: to === from ? form.locations[1].id : to,
      reference: "",
      notes: "",
      lines,
    },
  };
};

export const actions: Actions = {
  save: async ({ request, locals, platform }) => {
    const { user, env } = stockOpsGuard(locals, platform);
    const raw = readTransferForm(await request.formData());
    if (raw.lines === null) return fail(400, { error: "bad_line" });
    const res = await saveTransfer(
      { d1: env.DB, actorId: user.id, via: "admin" },
      null,
      raw,
    );
    if (!res.ok)
      return fail(res.error === "managed" ? 409 : 400, { error: res.error });
    throw redirect(303, `/admin/shop/transfers/${res.transfer.id}`);
  },
};
