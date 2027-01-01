/**
 * Supplier and purchase-order writes for the admin pages, the Admin API
 * and MCP (#368, part 4). One place for the rules every caller shares;
 * the admin role is checked by the caller. This adds:
 *
 *  - the Tonbab lock: while `stockOwner()` reports Tonbab, purchasing is
 *    read-only here (Tonbab owns stock, so it owns receiving too);
 *  - an audit row for every write;
 *  - after a receive: the cache purge, the `inventory.adjusted` webhook
 *    per line and back-in-stock mail, like a manual increase.
 */
import { logAudit } from "$lib/server/audit";
import { background, type BackgroundPlatform } from "$lib/server/background";
import { stockOwner } from "$lib/server/connectors/tonbab";
import type { ContentProvider } from "$lib/server/content/types";
import { markVariantChanged } from "$lib/server/shop/cache-purge";
import { dispatchEvent } from "$lib/server/webhooks";
import { notifyBackInStock } from "$plugins/shop/back-in-stock";
import {
  COST_METHODS,
  createPurchaseOrder,
  createSupplier,
  deletePurchaseOrder,
  deleteSupplier,
  getCostMethod,
  getSupplier,
  parsePoInput,
  parseSupplierInput,
  receivePurchaseOrder,
  setCostMethod,
  transitionPurchaseOrder,
  updatePurchaseOrder,
  updateSupplier,
  type CostMethod,
  type PoError,
  type PoTransition,
  type PurchaseOrderDetail,
  type ReceiveLine,
  type ReceivedLine,
  type Supplier,
  type SupplierError,
} from "$plugins/shop/purchase-orders";

export type PurchasingVia = "admin" | "admin_api" | "mcp";

export type PurchasingDeps = {
  d1: D1Database;
  actorId: string | null;
  via: PurchasingVia;
  apiKeyId?: string | null;
};

/** What a receive also needs: webhooks and mail run in the background. */
export type ReceiveDeps = PurchasingDeps & {
  env: App.Platform["env"];
  platform: BackgroundPlatform;
  content: ContentProvider;
};

export type SupplierWriteError = SupplierError | "managed";
export type PoWriteError = PoError | "managed";

async function locked(d1: D1Database): Promise<boolean> {
  return Boolean(await stockOwner(d1));
}

function meta(deps: PurchasingDeps, extra: Record<string, unknown>) {
  return {
    via: deps.via,
    ...(deps.apiKeyId ? { apiKeyId: deps.apiKeyId } : {}),
    ...extra,
  };
}

// ─── Suppliers ──────────────────────────────────────────────

export async function saveSupplier(
  deps: PurchasingDeps,
  id: string | null,
  raw: Record<string, unknown>,
): Promise<
  | { ok: true; supplier: Supplier; created: boolean }
  | { ok: false; error: SupplierWriteError }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const parsed = parseSupplierInput(raw);
  if (!parsed.ok) return parsed;
  if (id) {
    const res = await updateSupplier(deps.d1, id, parsed.input);
    if (!res.ok) return res;
    await logAudit(
      deps.d1,
      deps.actorId,
      "supplier.updated",
      id,
      meta(deps, {
        name: res.supplier.name,
        taxId: res.supplier.taxId,
        active: res.supplier.active,
        before: {
          name: res.before.name,
          taxId: res.before.taxId,
          active: res.before.active,
        },
      }),
    );
    return { ok: true, supplier: res.supplier, created: false };
  }
  const res = await createSupplier(deps.d1, parsed.input);
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    "supplier.created",
    res.supplier.id,
    meta(deps, { name: res.supplier.name, taxId: res.supplier.taxId }),
  );
  return { ok: true, supplier: res.supplier, created: true };
}

export async function removeSupplier(
  deps: PurchasingDeps,
  id: string,
): Promise<{ ok: true } | { ok: false; error: SupplierWriteError }> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const current = await getSupplier(deps.d1, id);
  const res = await deleteSupplier(deps.d1, id);
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    "supplier.deleted",
    id,
    meta(deps, { name: current?.name ?? null }),
  );
  return { ok: true };
}

// ─── Purchase orders ────────────────────────────────────────

function summary(po: PurchaseOrderDetail) {
  return {
    number: po.number,
    status: po.status,
    supplierId: po.supplierId,
    locationId: po.locationId,
    lines: po.lines.length,
    unitsOrdered: po.unitsOrdered,
    totalSatang: po.totalSatang,
  };
}

/** Create (id null) or save a purchase order. */
export async function savePurchaseOrder(
  deps: PurchasingDeps,
  id: string | null,
  raw: Record<string, unknown>,
): Promise<
  | { ok: true; order: PurchaseOrderDetail; created: boolean }
  | { ok: false; error: PoWriteError }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const parsed = parsePoInput(raw);
  if (!parsed.ok) return parsed;
  if (id) {
    const res = await updatePurchaseOrder(deps.d1, id, parsed.input);
    if (!res.ok) return res;
    await logAudit(
      deps.d1,
      deps.actorId,
      "purchase_order.updated",
      id,
      meta(deps, { ...summary(res.order), before: summary(res.before) }),
    );
    return { ok: true, order: res.order, created: false };
  }
  const res = await createPurchaseOrder(deps.d1, parsed.input, deps.actorId);
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    "purchase_order.created",
    res.order.id,
    meta(deps, summary(res.order)),
  );
  return { ok: true, order: res.order, created: true };
}

export async function movePurchaseOrder(
  deps: PurchasingDeps,
  id: string,
  to: PoTransition,
): Promise<
  { ok: true; order: PurchaseOrderDetail } | { ok: false; error: PoWriteError }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const res = await transitionPurchaseOrder(deps.d1, id, to);
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    `purchase_order.${to}`,
    id,
    meta(deps, { ...summary(res.order), from: res.from }),
  );
  return { ok: true, order: res.order };
}

export async function removePurchaseOrder(
  deps: PurchasingDeps,
  id: string,
): Promise<{ ok: true } | { ok: false; error: PoWriteError }> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const res = await deletePurchaseOrder(deps.d1, id);
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    "purchase_order.deleted",
    id,
    meta(deps, summary(res.order)),
  );
  return { ok: true };
}

export async function receiveStock(
  deps: ReceiveDeps,
  id: string,
  lines: ReceiveLine[],
  note: string | null = null,
): Promise<
  | {
      ok: true;
      order: PurchaseOrderDetail;
      received: ReceivedLine[];
      units: number;
    }
  | { ok: false; error: PoWriteError }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const res = await receivePurchaseOrder(deps.d1, id, lines, {
    note,
    actorId: deps.actorId,
    costMethod: await getCostMethod(deps.d1),
  });
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    "purchase_order.received",
    id,
    meta(deps, {
      number: res.order.number,
      status: res.order.status,
      locationId: res.order.locationId,
      units: res.units,
      note,
      lines: res.received.map((r) => ({
        variantId: r.variantId,
        sku: r.sku,
        qty: r.qty,
        previousOnHand: r.previousOnHand,
        newOnHand: r.onHand,
      })),
    }),
  );
  const now = new Date().toISOString();
  for (const r of res.received) {
    markVariantChanged(r.variantId);
    background(
      deps.platform,
      dispatchEvent(deps.content, {
        event: "inventory.adjusted",
        payload: {
          sku: r.sku,
          variant_id: r.variantId,
          on_hand: r.onHand,
          previous_on_hand: r.previousOnHand,
          reason: "po_receive",
          origin: { via: deps.via, purchase_order: res.order.number },
          updated_at: now,
        },
      }),
    );
    background(
      deps.platform,
      notifyBackInStock(deps.env, deps.d1, r.variantId),
    );
  }
  return res;
}

/** Receive every remaining unit on every line. */
export function remainingLines(po: PurchaseOrderDetail): ReceiveLine[] {
  return po.lines
    .filter((l) => l.qtyReceived < l.qtyOrdered)
    .map((l) => ({ lineId: l.id, qty: l.qtyOrdered - l.qtyReceived }));
}

// ─── Cost method ────────────────────────────────────────────

export async function saveCostMethod(
  deps: PurchasingDeps,
  raw: unknown,
): Promise<
  { ok: true; method: CostMethod } | { ok: false; error: "bad_method" }
> {
  if (!(COST_METHODS as readonly unknown[]).includes(raw))
    return { ok: false, error: "bad_method" };
  const method = raw as CostMethod;
  const before = await getCostMethod(deps.d1);
  if (before !== method) {
    await setCostMethod(deps.d1, method);
    await logAudit(
      deps.d1,
      deps.actorId,
      "settings.cost_method",
      "shopCostMethod",
      meta(deps, { method, before }),
    );
  }
  return { ok: true, method };
}

// ─── Form data ──────────────────────────────────────────────

export type PurchasableVariant = {
  id: string;
  title: string;
  sku: string | null;
  vendor: string | null;
  costSatang: number | null;
  imageMediaId: string | null;
};

/** Tracked, active variants for the line picker, with their cost. */
export async function loadPurchasableVariants(
  d1: D1Database,
  locale: string,
  limit = 5000,
): Promise<PurchasableVariant[]> {
  const res = await d1
    .prepare(
      `SELECT v.id, v.sku, p.vendor, i.cost_satang AS costSatang,
              COALESCE(v.media_id, p.featured_media_id) AS imageMediaId,
              COALESCE(lt.title, le.title, p.slug)
                || CASE WHEN (SELECT COUNT(*) FROM shop_product_variants s
                              WHERE s.product_id = v.product_id AND s.status = 'active') > 1
                        AND v.title_cached IS NOT NULL AND v.title_cached <> ''
                   THEN ' · ' || v.title_cached ELSE '' END AS title
       FROM shop_product_variants v
       JOIN shop_inventory_items i ON i.variant_id = v.id AND i.tracked = 1
       JOIN shop_products p ON p.id = v.product_id AND p.status <> 'archived'
       LEFT JOIN shop_product_localizations lt ON lt.product_id = p.id AND lt.locale = ?1
       LEFT JOIN shop_product_localizations le ON le.product_id = p.id AND le.locale = 'en'
       WHERE v.status = 'active'
       ORDER BY title COLLATE NOCASE, v.position
       LIMIT ?2`,
    )
    .bind(locale, limit)
    .all<PurchasableVariant>();
  return res.results ?? [];
}

/**
 * `?lines=variantId:qty,variantId:qty` from "Create PO for these" on
 * the Inventory page. Unknown ids are dropped; qty defaults to 1.
 */
export function parsePrefillLines(
  raw: string | null,
  known: Map<string, PurchasableVariant>,
): Array<{ variantId: string; qty: number; unitCostSatang: number | null }> {
  if (!raw) return [];
  const out: Array<{
    variantId: string;
    qty: number;
    unitCostSatang: number | null;
  }> = [];
  const seen = new Set<string>();
  for (const part of raw.split(",").slice(0, 200)) {
    const [id, q] = part.split(":");
    const v = known.get(id);
    if (!v || seen.has(id)) continue;
    seen.add(id);
    const qty = Number(q);
    out.push({
      variantId: id,
      qty: Number.isInteger(qty) && qty > 0 && qty <= 1_000_000 ? qty : 1,
      unitCostSatang: v.costSatang,
    });
  }
  return out;
}
