/**
 * /admin/shop/purchase-orders/[id]/print — a plain page to print or save
 * as PDF and send to the supplier (#368, part 4). No admin chrome; the
 * browser's print dialog does the rest. Admin and super admin.
 */
import { error } from "@sveltejs/kit";
import * as m from "$lib/paraglide/messages";
import { formatDate, formatMoney, formatNumber } from "$lib/i18n/format";
import { getLocale } from "$lib/paraglide/runtime";
import { getPurchaseOrder, getSupplier } from "$plugins/shop/purchase-orders";
import { getLocation } from "$plugins/shop/locations";
import { locationLabel } from "../../../inventory/labels";
import { purchasingGuard } from "../../guard";
import { poStatus } from "../../labels";
import type { RequestHandler } from "./$types";

const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

export const GET: RequestHandler = async ({ locals, platform, params }) => {
  const { env } = purchasingGuard(locals, platform);
  const po = await getPurchaseOrder(env.DB, params.id);
  if (!po) throw error(404, "Purchase order not found");
  const [supplier, location, settings] = await Promise.all([
    po.supplierId ? getSupplier(env.DB, po.supplierId) : null,
    getLocation(env.DB, po.locationId),
    locals.content.getSettings(),
  ]);
  const locale = getLocale() === "th" ? "th" : "en";
  const money = (s: number | null) =>
    s === null
      ? "—"
      : po.currency === "THB"
        ? formatMoney(s, locale)
        : `${(s / 100).toFixed(2)} ${esc(po.currency)}`;
  const s = settings as unknown as Record<string, unknown>;
  const buyer = String(s.merchantLegalName || s.siteName || "");
  const buyerTax = String(s.merchantTaxId || "");
  const addr = (a: Record<string, string | undefined>) =>
    [a.line1, a.line2, a.district, a.province, a.postcode]
      .filter(Boolean)
      .map(esc)
      .join(", ");
  const rows = po.lines
    .map(
      (l, i) => `<tr>
  <td class="n">${i + 1}</td>
  <td>${esc(l.title)}</td>
  <td>${esc(l.sku ?? "")}</td>
  <td class="n">${formatNumber(l.qtyOrdered, locale)}</td>
  <td class="n">${money(l.unitCostSatang)}</td>
  <td class="n">${l.unitCostSatang === null ? "—" : money(l.unitCostSatang * l.qtyOrdered)}</td>
</tr>`,
    )
    .join("\n");
  const supplierBlock = supplier
    ? `<strong>${esc(supplier.name)}</strong><br>
${supplier.taxId ? `${esc(m.sup_tax_id())}: ${esc(supplier.taxId)} (${esc(supplier.branch && supplier.branch !== "00000" ? m.sup_branch_code({ code: supplier.branch }) : m.sup_head_office())})<br>` : ""}
${addr(supplier.address) ? `${addr(supplier.address)}<br>` : ""}
${[supplier.contactName, supplier.phone, supplier.email].filter(Boolean).map(esc).join(" · ")}`
    : esc(m.po_no_supplier());
  const shipTo = location
    ? `<strong>${esc(locationLabel(location))}</strong><br>${addr(location.address)}${location.address.phone ? `<br>${esc(location.address.phone)}` : ""}`
    : esc(po.locationName);
  const html = `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(po.number)}</title>
<style>
  body { font-family: "IBM Plex Sans Thai", "Noto Sans Thai", system-ui, sans-serif; color: #111; margin: 0; padding: 24px; font-size: 14px; line-height: 1.5; }
  .page { max-width: 820px; margin: 0 auto; }
  h1 { font-size: 22px; margin: 0; }
  .top { display: flex; justify-content: space-between; gap: 24px; flex-wrap: wrap; border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 16px; }
  .muted { color: #555; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 16px; }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #555; margin: 0 0 4px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #ddd; vertical-align: top; }
  th { font-size: 12px; color: #555; border-bottom: 1px solid #111; }
  .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  tfoot td { font-weight: 600; border-bottom: none; }
  .notes { margin-top: 16px; white-space: pre-line; }
  .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 48px; margin-top: 56px; }
  .sign div { border-top: 1px solid #111; padding-top: 4px; text-align: center; color: #555; }
  .toolbar { margin-bottom: 16px; }
  .toolbar button { font: inherit; padding: 8px 16px; min-height: 44px; border: 1px solid #111; background: #fff; border-radius: 6px; cursor: pointer; }
  @media (max-width: 560px) { .cols, .sign { grid-template-columns: 1fr; } body { padding: 12px; } th:nth-child(3), td:nth-child(3) { display: none; } }
  @media print { .toolbar { display: none; } body { padding: 0; } }
</style>
</head>
<body>
<div class="page">
  <div class="toolbar"><button type="button" onclick="window.print()">${esc(m.po_print_button())}</button></div>
  <div class="top">
    <div>
      <h1>${esc(m.po_print_heading())} ${esc(po.number)}</h1>
      <div class="muted">${esc(poStatus(po.status).label)}${po.reference ? ` · ${esc(m.po_reference_short({ ref: po.reference }))}` : ""}</div>
    </div>
    <div class="n" style="text-align:right">
      ${buyer ? `<strong>${esc(buyer)}</strong><br>` : ""}
      ${buyerTax ? `${esc(m.sup_tax_id())}: ${esc(buyerTax)}<br>` : ""}
      ${esc(m.po_print_date())}: ${esc(formatDate(po.orderedAt ?? po.createdAt, locale))}<br>
      ${po.expectedAt ? `${esc(m.po_expected())}: ${esc(formatDate(po.expectedAt, locale))}` : ""}
    </div>
  </div>
  <div class="cols">
    <div><h2>${esc(m.po_supplier_title())}</h2>${supplierBlock}${supplier?.paymentTerms ? `<br>${esc(m.sup_payment_terms())}: ${esc(supplier.paymentTerms)}` : ""}</div>
    <div><h2>${esc(m.po_print_ship_to())}</h2>${shipTo}</div>
  </div>
  <table>
    <thead><tr><th class="n">#</th><th>${esc(m.po_col_product())}</th><th>${esc(m.inv_col_sku())}</th><th class="n">${esc(m.po_col_qty())}</th><th class="n">${esc(m.po_col_unit_cost())}</th><th class="n">${esc(m.po_col_line_total())}</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><td></td><td colspan="2">${esc(m.po_total_units({ count: formatNumber(po.unitsOrdered, locale) }))}</td><td></td><td></td><td class="n">${money(po.totalSatang)}</td></tr></tfoot>
  </table>
  ${po.notes ? `<div class="notes"><h2>${esc(m.po_notes())}</h2>${esc(po.notes)}</div>` : ""}
  <div class="sign"><div>${esc(m.po_print_sign_buyer())}</div><div>${esc(m.po_print_sign_supplier())}</div></div>
</div>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
    },
  });
};
