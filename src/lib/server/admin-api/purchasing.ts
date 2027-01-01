/**
 * Admin API for suppliers and purchase orders (#368, part 4):
 *
 *   GET    /suppliers                      (inventory:read)
 *   POST   /suppliers                      (inventory:write)
 *   PUT    /suppliers/{id}, DELETE         (inventory:write)
 *   GET    /purchase-orders                (inventory:read)  ?status=&supplier=&q=
 *   POST   /purchase-orders                (inventory:write) creates a draft
 *   GET    /purchase-orders/{id}           (inventory:read)
 *   PUT    /purchase-orders/{id}, DELETE   (inventory:write)
 *   POST   /purchase-orders/{id}/status    (inventory:write) { "to": "ordered" | "closed" | "cancelled" }
 *   POST   /purchase-orders/{id}/receive   (inventory:write) { "lines": [{ "sku" | "variant_id" | "line_id", "qty" }] } or { "all": true }
 *
 * Same rules as the admin pages (purchasing-admin.ts): Tonbab lock,
 * audit, and receiving writes `po_receive` ledger rows.
 */
import type { BackgroundPlatform } from "$lib/server/background";
import type { ContentProvider } from "$lib/server/content/types";
import {
  movePurchaseOrder,
  receiveStock,
  remainingLines,
  removePurchaseOrder,
  removeSupplier,
  savePurchaseOrder,
  saveSupplier,
  type PoWriteError,
  type SupplierWriteError,
} from "$lib/server/shop/purchasing-admin";
import {
  getPurchaseOrder,
  getSupplier,
  isPoStatus,
  listPurchaseOrders,
  listSuppliers,
  type PoTransition,
  type PurchaseOrder,
  type PurchaseOrderDetail,
  type ReceiveLine,
  type Supplier,
} from "$plugins/shop/purchase-orders";
import { AdminApiError, type AdminApiErrorCode } from "./errors";

type Key = { id: string; createdBy: string | null };

type ErrorEntry = [number, AdminApiErrorCode, string];

const MANAGED: ErrorEntry = [
  409,
  "conflict",
  "Stock is managed in Tonbab while it is connected. Purchasing is read-only here.",
];

const SUPPLIER_ERRORS: Record<SupplierWriteError, ErrorEntry> = {
  name_required: [400, "invalid_request", "name is required."],
  name_too_long: [400, "invalid_request", "name is at most 120 characters."],
  name_taken: [409, "conflict", "Another supplier has this name."],
  bad_tax_id: [
    400,
    "invalid_request",
    "tax_id must be a 13-digit Thai tax ID with a valid check digit.",
  ],
  bad_branch: [
    400,
    "invalid_request",
    "branch must be 5 digits (00000 = head office).",
  ],
  bad_email: [400, "invalid_request", "email is not valid."],
  not_found: [404, "not_found", "No such supplier."],
  in_use: [
    409,
    "conflict",
    "Purchase orders name this supplier. Set active to false instead.",
  ],
  managed: MANAGED,
};

const PO_ERRORS: Record<PoWriteError, ErrorEntry> = {
  not_found: [404, "not_found", "No such purchase order."],
  bad_line: [
    400,
    "invalid_request",
    "Each line needs a variant and a whole qty of 1 or more; unit cost is 0 or more.",
  ],
  too_many_lines: [400, "invalid_request", "At most 200 lines."],
  duplicate_line: [400, "invalid_request", "A variant appears twice."],
  unknown_variant: [400, "invalid_request", "A line names an unknown variant."],
  not_tracked: [400, "not_tracked", "A line's variant does not track stock."],
  bad_supplier: [400, "invalid_request", "supplier_id is not a supplier."],
  bad_location: [
    400,
    "invalid_request",
    "location must be the id of an active location.",
  ],
  bad_date: [400, "invalid_request", "expected_at must be YYYY-MM-DD."],
  bad_currency: [400, "invalid_request", "currency must be a 3-letter code."],
  no_lines: [409, "conflict", "Add at least one line before ordering."],
  supplier_required: [409, "conflict", "Choose a supplier before ordering."],
  not_editable: [
    409,
    "conflict",
    "Only a draft can change its lines or be deleted.",
  ],
  bad_transition: [
    409,
    "conflict",
    "This purchase order cannot do that in its current status.",
  ],
  nothing_to_receive: [400, "invalid_request", "Nothing to receive."],
  over_receive: [
    409,
    "conflict",
    "That is more than is still to come on a line.",
  ],
  conflict: [
    409,
    "conflict",
    "Someone changed this purchase order at the same time. Reload and try again.",
  ],
  managed: MANAGED,
};

function fail<E extends string>(
  table: Record<E, ErrorEntry>,
  error: E,
  details?: Record<string, unknown>,
): never {
  const [status, code, message] = table[error];
  throw new AdminApiError(status, code, message, details);
}

function asBody(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new AdminApiError(400, "invalid_request", "Body must be an object.");
  }
  return input as Record<string, unknown>;
}

function deps(d1: D1Database, key: Key) {
  return {
    d1,
    actorId: key.createdBy,
    via: "admin_api" as const,
    apiKeyId: key.id,
  };
}

// ─── Suppliers ──────────────────────────────────────────────

export function supplierJson(s: Supplier) {
  return {
    id: s.id,
    name: s.name,
    tax_id: s.taxId,
    branch: s.branch,
    contact_name: s.contactName,
    email: s.email,
    phone: s.phone,
    address: s.address,
    payment_terms: s.paymentTerms,
    notes: s.notes,
    active: s.active,
    created_at: s.createdAt,
    updated_at: s.updatedAt,
  };
}

export async function listSuppliersViaApi(d1: D1Database) {
  return { data: (await listSuppliers(d1)).map(supplierJson) };
}

function supplierFields(b: Record<string, unknown>, base?: Supplier) {
  const pick = <T>(k: string, fallback: T) =>
    b[k] !== undefined ? b[k] : fallback;
  return {
    name: pick("name", base?.name),
    taxId: pick("tax_id", base?.taxId),
    branch: pick("branch", base?.branch),
    contactName: pick("contact_name", base?.contactName),
    email: pick("email", base?.email),
    phone: pick("phone", base?.phone),
    address: pick("address", base?.address ?? {}),
    paymentTerms: pick("payment_terms", base?.paymentTerms),
    notes: pick("notes", base?.notes),
    active: pick("active", base?.active ?? true),
  };
}

export async function createSupplierViaApi(
  d1: D1Database,
  key: Key,
  input: unknown,
) {
  const res = await saveSupplier(
    deps(d1, key),
    null,
    supplierFields(asBody(input)),
  );
  if (!res.ok) fail(SUPPLIER_ERRORS, res.error);
  return supplierJson(res.supplier);
}

/** Fields left out keep their current value. */
export async function updateSupplierViaApi(
  d1: D1Database,
  key: Key,
  id: string,
  input: unknown,
) {
  const b = asBody(input);
  const current = await getSupplier(d1, id);
  if (!current) fail(SUPPLIER_ERRORS, "not_found", { id });
  const res = await saveSupplier(deps(d1, key), id, supplierFields(b, current));
  if (!res.ok) fail(SUPPLIER_ERRORS, res.error, { id });
  return supplierJson(res.supplier);
}

export async function deleteSupplierViaApi(
  d1: D1Database,
  key: Key,
  id: string,
) {
  const res = await removeSupplier(deps(d1, key), id);
  if (!res.ok) fail(SUPPLIER_ERRORS, res.error, { id });
  return { id, deleted: true };
}

// ─── Purchase orders ────────────────────────────────────────

function poSummaryJson(p: PurchaseOrder) {
  return {
    id: p.id,
    number: p.number,
    status: p.status,
    supplier_id: p.supplierId,
    supplier_name: p.supplierName,
    location: p.locationId,
    expected_at: p.expectedAt,
    currency: p.currency,
    reference: p.reference,
    notes: p.notes,
    units_ordered: p.unitsOrdered,
    units_received: p.unitsReceived,
    total_satang: p.totalSatang,
    ordered_at: p.orderedAt,
    received_at: p.receivedAt,
    closed_at: p.closedAt,
    cancelled_at: p.cancelledAt,
    created_at: p.createdAt,
    updated_at: p.updatedAt,
  };
}

export function poJson(p: PurchaseOrderDetail) {
  return {
    ...poSummaryJson(p),
    lines: p.lines.map((l) => ({
      id: l.id,
      variant_id: l.variantId,
      sku: l.sku,
      title: l.title,
      qty_ordered: l.qtyOrdered,
      qty_received: l.qtyReceived,
      unit_cost_satang: l.unitCostSatang,
    })),
    receipts: p.receipts.map((r) => ({
      id: r.id,
      seq: r.seq,
      units: r.units,
      note: r.note,
      created_at: r.createdAt,
    })),
  };
}

export async function listPurchaseOrdersViaApi(d1: D1Database, url: URL) {
  const status = url.searchParams.get("status") ?? "";
  if (status && status !== "open" && !isPoStatus(status)) {
    throw new AdminApiError(
      400,
      "invalid_request",
      "status must be open, draft, ordered, partial, received, closed or cancelled.",
    );
  }
  const rawLimit = Number(url.searchParams.get("limit") ?? 50);
  const limit = Number.isInteger(rawLimit)
    ? Math.min(Math.max(rawLimit, 1), 200)
    : 50;
  const rows = await listPurchaseOrders(
    d1,
    {
      status: status as PurchaseOrder["status"] | "open" | "",
      supplierId: url.searchParams.get("supplier")?.slice(0, 64) || undefined,
      q: url.searchParams.get("q")?.slice(0, 100) || undefined,
    },
    limit,
  );
  return { data: rows.map(poSummaryJson) };
}

export async function getPurchaseOrderViaApi(d1: D1Database, id: string) {
  const po = await getPurchaseOrder(d1, id);
  if (!po) fail(PO_ERRORS, "not_found", { id });
  return poJson(po);
}

/** Lines may name a variant by `variant_id` or `sku`. */
async function resolveLines(
  d1: D1Database,
  lines: unknown,
): Promise<unknown[] | undefined> {
  if (lines === undefined) return undefined;
  if (!Array.isArray(lines)) fail(PO_ERRORS, "bad_line");
  const out: unknown[] = [];
  for (const l of lines) {
    if (!l || typeof l !== "object") fail(PO_ERRORS, "bad_line");
    const o = l as Record<string, unknown>;
    let variantId = typeof o.variant_id === "string" ? o.variant_id : null;
    if (!variantId && typeof o.sku === "string") {
      const v = await d1
        .prepare(`SELECT id FROM shop_product_variants WHERE sku = ?1`)
        .bind(o.sku.trim())
        .first<{ id: string }>();
      if (!v) fail(PO_ERRORS, "unknown_variant", { sku: o.sku });
      variantId = v.id;
    }
    out.push({
      variantId,
      qty: o.qty,
      unitCostSatang: o.unit_cost_satang ?? null,
    });
  }
  return out;
}

export async function createPurchaseOrderViaApi(
  d1: D1Database,
  key: Key,
  input: unknown,
) {
  const b = asBody(input);
  const res = await savePurchaseOrder(deps(d1, key), null, {
    supplierId: b.supplier_id,
    locationId: b.location,
    expectedAt: b.expected_at,
    currency: b.currency,
    reference: b.reference,
    notes: b.notes,
    lines: (await resolveLines(d1, b.lines)) ?? [],
  });
  if (!res.ok) fail(PO_ERRORS, res.error);
  return poJson(res.order);
}

/** Fields left out keep their value. On an open order only expected_at, reference and notes change. */
export async function updatePurchaseOrderViaApi(
  d1: D1Database,
  key: Key,
  id: string,
  input: unknown,
) {
  const b = asBody(input);
  const po = await getPurchaseOrder(d1, id);
  if (!po) fail(PO_ERRORS, "not_found", { id });
  const keep = <T>(k: string, v: T) => (b[k] !== undefined ? b[k] : v);
  const lines =
    (await resolveLines(d1, b.lines)) ??
    po.lines.map((l) => ({
      variantId: l.variantId,
      qty: l.qtyOrdered,
      unitCostSatang: l.unitCostSatang,
    }));
  const res = await savePurchaseOrder(deps(d1, key), id, {
    supplierId: keep("supplier_id", po.supplierId),
    locationId: keep("location", po.locationId),
    expectedAt: keep("expected_at", po.expectedAt),
    currency: keep("currency", po.currency),
    reference: keep("reference", po.reference),
    notes: keep("notes", po.notes),
    lines,
  });
  if (!res.ok) fail(PO_ERRORS, res.error, { id });
  return poJson(res.order);
}

export async function deletePurchaseOrderViaApi(
  d1: D1Database,
  key: Key,
  id: string,
) {
  const res = await removePurchaseOrder(deps(d1, key), id);
  if (!res.ok) fail(PO_ERRORS, res.error, { id });
  return { id, deleted: true };
}

export async function transitionPurchaseOrderViaApi(
  d1: D1Database,
  key: Key,
  id: string,
  input: unknown,
) {
  const to = asBody(input).to;
  if (to !== "ordered" && to !== "closed" && to !== "cancelled") {
    throw new AdminApiError(
      400,
      "invalid_request",
      "to must be ordered, closed or cancelled.",
      { field: "to" },
    );
  }
  const res = await movePurchaseOrder(deps(d1, key), id, to as PoTransition);
  if (!res.ok) fail(PO_ERRORS, res.error, { id });
  return poJson(res.order);
}

type ReceiveApiDeps = {
  env: App.Platform["env"];
  content: ContentProvider;
  platform: BackgroundPlatform;
  apiKey: Key;
};

export async function receivePurchaseOrderViaApi(
  d: ReceiveApiDeps,
  id: string,
  input: unknown,
) {
  const d1 = d.env.DB;
  const b = asBody(input);
  const po = await getPurchaseOrder(d1, id);
  if (!po) fail(PO_ERRORS, "not_found", { id });
  let lines: ReceiveLine[];
  if (b.all === true) {
    lines = remainingLines(po);
    if (lines.length === 0) fail(PO_ERRORS, "bad_transition", { id });
  } else {
    if (!Array.isArray(b.lines)) fail(PO_ERRORS, "nothing_to_receive", { id });
    lines = [];
    for (const l of b.lines as unknown[]) {
      const o = (l ?? {}) as Record<string, unknown>;
      const line = po.lines.find(
        (x) =>
          (typeof o.line_id === "string" && x.id === o.line_id) ||
          (typeof o.variant_id === "string" && x.variantId === o.variant_id) ||
          (typeof o.sku === "string" && x.sku !== null && x.sku === o.sku),
      );
      if (!line) fail(PO_ERRORS, "bad_line", { id });
      lines.push({ lineId: line.id, qty: Number(o.qty) });
    }
  }
  const res = await receiveStock(
    {
      ...deps(d1, d.apiKey),
      env: d.env,
      platform: d.platform,
      content: d.content,
    },
    id,
    lines,
    typeof b.note === "string" ? b.note.slice(0, 500) : null,
  );
  if (!res.ok) fail(PO_ERRORS, res.error, { id });
  return { ...poJson(res.order), received_units: res.units };
}
