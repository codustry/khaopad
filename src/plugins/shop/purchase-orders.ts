/**
 * Suppliers and purchase orders (#368, part 4).
 *
 * A purchase order (PO) moves through
 *
 *   draft → ordered → partial → received → closed
 *                 ↘ cancelled (nothing received yet)
 *
 * Only a draft can change its lines. Receiving (full or partial) books
 * `po_receive` movements at the order's location through the same SQL
 * as `applyMovement()`, in ONE batch with the line counts, the receipt
 * row and the variant cost. So a receive either lands whole or not at
 * all, and the ledger stays balanced.
 *
 * Variant cost follows a store setting: `average` (moving average over
 * the stock on hand) or `last` (the latest unit cost). Orders in another
 * currency than THB never touch the cost.
 *
 * Open orders (ordered, partial) are what "Incoming" counts on
 * Products › Inventory. Rules about who may do this (admin role, the
 * Tonbab lock, audit) live in $lib/server/shop/purchasing-admin.ts.
 */
import { nanoid } from "nanoid";
import { movementStatements } from "./inventory-movements";
import { fulfilmentLocationId, isActiveLocation } from "./locations";

// ─── Suppliers ──────────────────────────────────────────────

export type SupplierAddress = {
  line1?: string;
  line2?: string;
  district?: string;
  province?: string;
  postcode?: string;
  country?: string;
};

export type Supplier = {
  id: string;
  name: string;
  /** Thai tax ID: 13 digits. */
  taxId: string | null;
  /** Branch code: 5 digits, `00000` = head office. */
  branch: string | null;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  address: SupplierAddress;
  paymentTerms: string | null;
  notes: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SupplierInput = Omit<Supplier, "id" | "createdAt" | "updatedAt">;

export type SupplierError =
  | "name_required"
  | "name_too_long"
  | "name_taken"
  | "bad_tax_id"
  | "bad_branch"
  | "bad_email"
  | "not_found"
  | "in_use";

type SupplierRow = {
  id: string;
  name: string;
  tax_id: string | null;
  branch: string | null;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  address_json: string | null;
  payment_terms: string | null;
  notes: string | null;
  active: number;
  created_at: string;
  updated_at: string;
};

function parseJson<T extends object>(raw: string | null): T {
  if (!raw) return {} as T;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as T) : ({} as T);
  } catch {
    return {} as T;
  }
}

function toSupplier(r: SupplierRow): Supplier {
  return {
    id: r.id,
    name: r.name,
    taxId: r.tax_id,
    branch: r.branch,
    contactName: r.contact_name,
    email: r.email,
    phone: r.phone,
    address: parseJson<SupplierAddress>(r.address_json),
    paymentTerms: r.payment_terms,
    notes: r.notes,
    active: r.active === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/**
 * A Thai tax ID (เลขประจำตัวผู้เสียภาษี): 13 digits, the last one a
 * check digit (mod 11). Spaces and dashes are ignored.
 */
export function isThaiTaxId(raw: string): boolean {
  const d = raw.replace(/[\s-]/g, "");
  if (!/^\d{13}$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(d[12]);
}

const ADDRESS_KEYS = [
  "line1",
  "line2",
  "district",
  "province",
  "postcode",
  "country",
] as const;

function text(v: unknown, max: number): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

/** Validates raw fields (form or JSON). Pure. */
export function parseSupplierInput(
  raw: Record<string, unknown>,
): { ok: true; input: SupplierInput } | { ok: false; error: SupplierError } {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return { ok: false, error: "name_required" };
  if (name.length > 120) return { ok: false, error: "name_too_long" };
  const taxRaw = text(raw.taxId ?? raw.tax_id, 40);
  const taxId = taxRaw ? taxRaw.replace(/[\s-]/g, "") : null;
  if (taxId && !isThaiTaxId(taxId)) return { ok: false, error: "bad_tax_id" };
  const branchRaw = text(raw.branch, 10);
  if (branchRaw && !/^\d{5}$/.test(branchRaw))
    return { ok: false, error: "bad_branch" };
  // A tax ID without a branch means the head office.
  const branch = branchRaw ?? (taxId ? "00000" : null);
  const email = text(raw.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { ok: false, error: "bad_email" };
  const rawAddress =
    raw.address && typeof raw.address === "object"
      ? (raw.address as Record<string, unknown>)
      : raw;
  const address: SupplierAddress = {};
  for (const k of ADDRESS_KEYS) {
    const v = text(rawAddress[k], 200);
    if (v) address[k] = v;
  }
  const active =
    raw.active === undefined || raw.active === null
      ? true
      : raw.active === true ||
        raw.active === "true" ||
        raw.active === "on" ||
        raw.active === "1" ||
        raw.active === 1;
  return {
    ok: true,
    input: {
      name,
      taxId,
      branch,
      contactName: text(raw.contactName ?? raw.contact_name, 120),
      email,
      phone: text(raw.phone, 40),
      address,
      paymentTerms: text(raw.paymentTerms ?? raw.payment_terms, 120),
      notes: text(raw.notes, 1000),
      active,
    },
  };
}

export async function listSuppliers(d1: D1Database): Promise<Supplier[]> {
  const res = await d1
    .prepare(
      `SELECT * FROM shop_suppliers ORDER BY active DESC, name COLLATE NOCASE`,
    )
    .all<SupplierRow>();
  return (res.results ?? []).map(toSupplier);
}

export async function getSupplier(
  d1: D1Database,
  id: string,
): Promise<Supplier | null> {
  const r = await d1
    .prepare(`SELECT * FROM shop_suppliers WHERE id = ?1`)
    .bind(id)
    .first<SupplierRow>();
  return r ? toSupplier(r) : null;
}

async function supplierNameTaken(
  d1: D1Database,
  name: string,
  exceptId: string | null,
): Promise<boolean> {
  const r = await d1
    .prepare(
      `SELECT 1 AS ok FROM shop_suppliers WHERE name = ?1 COLLATE NOCASE AND id <> ?2`,
    )
    .bind(name, exceptId ?? "")
    .first<{ ok: number }>();
  return Boolean(r);
}

function supplierBinds(input: SupplierInput) {
  return [
    input.name,
    input.taxId,
    input.branch,
    input.contactName,
    input.email,
    input.phone,
    JSON.stringify(input.address),
    input.paymentTerms,
    input.notes,
    input.active ? 1 : 0,
  ];
}

export async function createSupplier(
  d1: D1Database,
  input: SupplierInput,
): Promise<
  { ok: true; supplier: Supplier } | { ok: false; error: SupplierError }
> {
  if (await supplierNameTaken(d1, input.name, null))
    return { ok: false, error: "name_taken" };
  const id = `sup_${nanoid(10)}`;
  const now = new Date().toISOString();
  await d1
    .prepare(
      `INSERT INTO shop_suppliers (id, name, tax_id, branch, contact_name, email, phone, address_json, payment_terms, notes, active, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)`,
    )
    .bind(id, ...supplierBinds(input), now)
    .run();
  return { ok: true, supplier: (await getSupplier(d1, id))! };
}

export async function updateSupplier(
  d1: D1Database,
  id: string,
  input: SupplierInput,
): Promise<
  | { ok: true; supplier: Supplier; before: Supplier }
  | { ok: false; error: SupplierError }
> {
  const before = await getSupplier(d1, id);
  if (!before) return { ok: false, error: "not_found" };
  if (await supplierNameTaken(d1, input.name, id))
    return { ok: false, error: "name_taken" };
  await d1
    .prepare(
      `UPDATE shop_suppliers SET name = ?2, tax_id = ?3, branch = ?4, contact_name = ?5, email = ?6, phone = ?7,
         address_json = ?8, payment_terms = ?9, notes = ?10, active = ?11, updated_at = ?12
       WHERE id = ?1`,
    )
    .bind(id, ...supplierBinds(input), new Date().toISOString())
    .run();
  return { ok: true, supplier: (await getSupplier(d1, id))!, before };
}

/** Delete a supplier no purchase order names; otherwise switch it off. */
export async function deleteSupplier(
  d1: D1Database,
  id: string,
): Promise<{ ok: true } | { ok: false; error: SupplierError }> {
  if (!(await getSupplier(d1, id))) return { ok: false, error: "not_found" };
  const used = await d1
    .prepare(
      `SELECT 1 AS ok FROM shop_purchase_orders WHERE supplier_id = ?1 LIMIT 1`,
    )
    .bind(id)
    .first<{ ok: number }>();
  if (used) return { ok: false, error: "in_use" };
  await d1.prepare(`DELETE FROM shop_suppliers WHERE id = ?1`).bind(id).run();
  return { ok: true };
}

// ─── Cost method (store setting) ────────────────────────────

export const COST_METHODS = ["average", "last"] as const;
export type CostMethod = (typeof COST_METHODS)[number];
export const COST_METHOD_KEY = "shopCostMethod";

export async function getCostMethod(d1: D1Database): Promise<CostMethod> {
  const r = await d1
    .prepare(`SELECT value FROM site_settings WHERE key = ?1`)
    .bind(COST_METHOD_KEY)
    .first<{ value: string }>();
  return r?.value === "last" || r?.value === '"last"' ? "last" : "average";
}

export async function setCostMethod(
  d1: D1Database,
  method: CostMethod,
): Promise<void> {
  await d1
    .prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(COST_METHOD_KEY, method, new Date().toISOString())
    .run();
}

// ─── Purchase orders ────────────────────────────────────────

export const PO_STATUSES = [
  "draft",
  "ordered",
  "partial",
  "received",
  "closed",
  "cancelled",
] as const;
export type PoStatus = (typeof PO_STATUSES)[number];
/** Orders whose remaining units count as Incoming. */
export const OPEN_PO_STATUSES = ["ordered", "partial"] as const;

export function isPoStatus(v: unknown): v is PoStatus {
  return (
    typeof v === "string" && (PO_STATUSES as readonly string[]).includes(v)
  );
}

export const PO_MAX_LINES = 200;
export const PO_MAX_QTY = 1_000_000;
/** ฿10,000,000 per unit is plenty; stops a typo in satang. */
export const PO_MAX_UNIT_COST_SATANG = 1_000_000_000;

export type PoLineInput = {
  variantId: string;
  qty: number;
  /** Null when not known yet; then the variant cost is left alone. */
  unitCostSatang: number | null;
};

export type PoInput = {
  supplierId: string | null;
  locationId: string | null;
  expectedAt: string | null;
  reference: string | null;
  notes: string | null;
  currency: string;
  lines: PoLineInput[];
};

export type PoError =
  | "not_found"
  | "bad_line"
  | "too_many_lines"
  | "duplicate_line"
  | "unknown_variant"
  | "not_tracked"
  | "bad_supplier"
  | "bad_location"
  | "bad_date"
  | "bad_currency"
  | "no_lines"
  | "supplier_required"
  | "not_editable"
  | "bad_transition"
  | "nothing_to_receive"
  | "over_receive"
  | "conflict";

export type PoLine = {
  id: string;
  variantId: string;
  productId: string | null;
  title: string;
  sku: string | null;
  qtyOrdered: number;
  qtyReceived: number;
  unitCostSatang: number | null;
  /** Variant still exists and tracks stock. */
  receivable: boolean;
};

export type PoReceipt = {
  id: string;
  seq: number;
  units: number;
  note: string | null;
  actorName: string | null;
  createdAt: string;
};

export type PurchaseOrder = {
  id: string;
  number: string;
  supplierId: string | null;
  supplierName: string | null;
  locationId: string;
  locationName: string;
  status: PoStatus;
  expectedAt: string | null;
  currency: string;
  reference: string | null;
  notes: string | null;
  createdBy: string | null;
  orderedAt: string | null;
  receivedAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  unitsOrdered: number;
  unitsReceived: number;
  /** Sum of qty × unit cost over lines with a cost. */
  totalSatang: number;
};

export type PurchaseOrderDetail = PurchaseOrder & {
  lines: PoLine[];
  receipts: PoReceipt[];
};

const MONEY_RE = /^\d+(\.\d{1,2})?$/;

/** "1,250.50" → 125050 satang; "" → null; junk → undefined. */
export function bahtToSatang(raw: unknown): number | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return undefined;
    return Math.round(raw * 100);
  }
  const t = String(raw).replace(/[,\s฿]/g, "");
  if (!t) return null;
  if (!MONEY_RE.test(t)) return undefined;
  return Math.round(Number(t) * 100);
}

function dateOnly(raw: unknown): string | null | undefined {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") return undefined;
  const t = raw.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t)))
    return undefined;
  return t;
}

/**
 * Validates raw fields. `lines` is an array of
 * `{ variantId|variant_id, qty, unitCost (baht) | unitCostSatang }`.
 * Pure: whether the variants, supplier and location exist is checked
 * when saving.
 */
export function parsePoInput(
  raw: Record<string, unknown>,
): { ok: true; input: PoInput } | { ok: false; error: PoError } {
  const expectedAt = dateOnly(raw.expectedAt ?? raw.expected_at);
  if (expectedAt === undefined) return { ok: false, error: "bad_date" };
  const currencyRaw = text(raw.currency, 3)?.toUpperCase() ?? "THB";
  if (!/^[A-Z]{3}$/.test(currencyRaw))
    return { ok: false, error: "bad_currency" };
  const rawLines = Array.isArray(raw.lines) ? raw.lines : [];
  if (rawLines.length > PO_MAX_LINES)
    return { ok: false, error: "too_many_lines" };
  const lines: PoLineInput[] = [];
  const seen = new Set<string>();
  for (const l of rawLines) {
    if (!l || typeof l !== "object") return { ok: false, error: "bad_line" };
    const o = l as Record<string, unknown>;
    const variantId = text(o.variantId ?? o.variant_id, 64);
    const qty = Number(o.qty ?? o.quantity);
    if (!variantId || !Number.isInteger(qty) || qty < 1 || qty > PO_MAX_QTY)
      return { ok: false, error: "bad_line" };
    let cost: number | null | undefined;
    if (o.unitCostSatang !== undefined || o.unit_cost_satang !== undefined) {
      const c =
        o.unitCostSatang !== undefined ? o.unitCostSatang : o.unit_cost_satang;
      cost =
        c === null || c === ""
          ? null
          : Number.isInteger(Number(c)) && Number(c) >= 0
            ? Number(c)
            : undefined;
    } else {
      cost = bahtToSatang(o.unitCost ?? o.unit_cost);
    }
    if (cost === undefined || (cost !== null && cost > PO_MAX_UNIT_COST_SATANG))
      return { ok: false, error: "bad_line" };
    if (seen.has(variantId)) return { ok: false, error: "duplicate_line" };
    seen.add(variantId);
    lines.push({ variantId, qty, unitCostSatang: cost });
  }
  return {
    ok: true,
    input: {
      supplierId: text(raw.supplierId ?? raw.supplier_id, 64),
      locationId: text(raw.locationId ?? raw.location_id, 64),
      expectedAt,
      reference: text(raw.reference, 120),
      notes: text(raw.notes, 2000),
      currency: currencyRaw,
      lines,
    },
  };
}

type PoRow = {
  id: string;
  number: string;
  supplier_id: string | null;
  supplier_name: string | null;
  location_id: string;
  location_name: string | null;
  status: string;
  expected_at: string | null;
  currency: string;
  reference: string | null;
  notes: string | null;
  created_by: string | null;
  ordered_at: string | null;
  received_at: string | null;
  closed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  units_ordered: number | null;
  units_received: number | null;
  total_satang: number | null;
};

const PO_SELECT = `SELECT po.*, s.name AS supplier_name, loc.name AS location_name,
    (SELECT COALESCE(SUM(qty_ordered), 0) FROM shop_purchase_order_lines WHERE purchase_order_id = po.id) AS units_ordered,
    (SELECT COALESCE(SUM(qty_received), 0) FROM shop_purchase_order_lines WHERE purchase_order_id = po.id) AS units_received,
    (SELECT COALESCE(SUM(qty_ordered * unit_cost_satang), 0) FROM shop_purchase_order_lines WHERE purchase_order_id = po.id AND unit_cost_satang IS NOT NULL) AS total_satang
  FROM shop_purchase_orders po
  LEFT JOIN shop_suppliers s ON s.id = po.supplier_id
  LEFT JOIN shop_locations loc ON loc.id = po.location_id`;

function toPo(r: PoRow): PurchaseOrder {
  return {
    id: r.id,
    number: r.number,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    locationId: r.location_id,
    locationName: r.location_name ?? r.location_id,
    status: isPoStatus(r.status) ? r.status : "draft",
    expectedAt: r.expected_at,
    currency: r.currency,
    reference: r.reference,
    notes: r.notes,
    createdBy: r.created_by,
    orderedAt: r.ordered_at,
    receivedAt: r.received_at,
    closedAt: r.closed_at,
    cancelledAt: r.cancelled_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    unitsOrdered: r.units_ordered ?? 0,
    unitsReceived: r.units_received ?? 0,
    totalSatang: r.total_satang ?? 0,
  };
}

export type PoListQuery = {
  status?: PoStatus | "open" | "";
  supplierId?: string;
  q?: string;
};

export async function listPurchaseOrders(
  d1: D1Database,
  query: PoListQuery = {},
  limit = 2000,
): Promise<PurchaseOrder[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (query.status === "open") {
    where.push(`po.status IN ('draft', 'ordered', 'partial')`);
  } else if (query.status) {
    binds.push(query.status);
    where.push(`po.status = ?${binds.length}`);
  }
  if (query.supplierId) {
    binds.push(query.supplierId);
    where.push(`po.supplier_id = ?${binds.length}`);
  }
  if (query.q) {
    binds.push(`%${query.q.replace(/[%_]/g, "")}%`);
    const n = binds.length;
    where.push(
      `(po.number LIKE ?${n} OR po.reference LIKE ?${n} OR s.name LIKE ?${n}
        OR EXISTS (SELECT 1 FROM shop_purchase_order_lines pl WHERE pl.purchase_order_id = po.id AND (pl.sku LIKE ?${n} OR pl.title LIKE ?${n})))`,
    );
  }
  binds.push(limit);
  const res = await d1
    .prepare(
      `${PO_SELECT}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
       ORDER BY po.created_at DESC, po.number DESC LIMIT ?${binds.length}`,
    )
    .bind(...binds)
    .all<PoRow>();
  return (res.results ?? []).map(toPo);
}

export async function getPurchaseOrder(
  d1: D1Database,
  id: string,
): Promise<PurchaseOrderDetail | null> {
  const [head, lines, receipts] = await d1.batch([
    d1.prepare(`${PO_SELECT} WHERE po.id = ?1`).bind(id),
    d1
      .prepare(
        `SELECT pl.id, pl.variant_id AS variantId, v.product_id AS productId,
                pl.title, pl.sku, pl.qty_ordered AS qtyOrdered, pl.qty_received AS qtyReceived,
                pl.unit_cost_satang AS unitCostSatang,
                CASE WHEN i.tracked = 1 THEN 1 ELSE 0 END AS receivable
         FROM shop_purchase_order_lines pl
         LEFT JOIN shop_product_variants v ON v.id = pl.variant_id
         LEFT JOIN shop_inventory_items i ON i.variant_id = pl.variant_id
         WHERE pl.purchase_order_id = ?1
         ORDER BY pl.position, pl.rowid`,
      )
      .bind(id),
    d1
      .prepare(
        `SELECT r.id, r.seq, r.units, r.note, u.name AS actorName, r.created_at AS createdAt
         FROM shop_purchase_order_receipts r
         LEFT JOIN users u ON u.id = r.actor_id
         WHERE r.purchase_order_id = ?1
         ORDER BY r.seq DESC`,
      )
      .bind(id),
  ]);
  const row = head.results?.[0] as PoRow | undefined;
  if (!row) return null;
  return {
    ...toPo(row),
    lines: (
      (lines.results ?? []) as Array<
        Omit<PoLine, "receivable"> & { receivable: number }
      >
    ).map((l) => ({ ...l, receivable: l.receivable === 1 })),
    receipts: (receipts.results ?? []) as PoReceipt[],
  };
}

/** Units still expected, per `variantId:locationId` (open orders only). */
export async function incomingByLevel(
  d1: D1Database,
): Promise<Map<string, number>> {
  const res = await d1
    .prepare(
      `SELECT pl.variant_id AS variantId, po.location_id AS locationId,
              SUM(pl.qty_ordered - pl.qty_received) AS qty
       FROM shop_purchase_order_lines pl
       JOIN shop_purchase_orders po ON po.id = pl.purchase_order_id
       WHERE po.status IN ('ordered', 'partial') AND pl.qty_received < pl.qty_ordered
       GROUP BY pl.variant_id, po.location_id`,
    )
    .all<{ variantId: string; locationId: string; qty: number }>();
  return new Map(
    (res.results ?? []).map((r) => [`${r.variantId}:${r.locationId}`, r.qty]),
  );
}

/** Next number in the PO-0001 series. */
async function nextNumber(d1: D1Database): Promise<string> {
  const r = await d1
    .prepare(
      `SELECT COALESCE(MAX(CAST(SUBSTR(number, 4) AS INTEGER)), 0) + 1 AS n
       FROM shop_purchase_orders WHERE number LIKE 'PO-%'`,
    )
    .first<{ n: number }>();
  return `PO-${String(r?.n ?? 1).padStart(4, "0")}`;
}

/** Units on hand for variant ?1 across every location. */
const ON_HAND_ALL = `(SELECT COALESCE(SUM(l.on_hand), 0)
  FROM shop_inventory_levels l
  JOIN shop_inventory_items i ON i.id = l.item_id
  WHERE i.variant_id = ?1)`;

export type VariantInfo = {
  id: string;
  sku: string | null;
  title: string;
  tracked: number | null;
};

export async function variantsFor(
  d1: D1Database,
  ids: string[],
): Promise<Map<string, VariantInfo>> {
  if (ids.length === 0) return new Map();
  const out = new Map<string, VariantInfo>();
  // D1 caps bound parameters per statement; 90 is well under it.
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const res = await d1
      .prepare(
        `SELECT v.id, v.sku, i.tracked,
                COALESCE(le.title, lt.title, p.slug)
                  || CASE WHEN (SELECT COUNT(*) FROM shop_product_variants s WHERE s.product_id = v.product_id) > 1
                          AND v.title_cached IS NOT NULL AND v.title_cached <> ''
                     THEN ' · ' || v.title_cached ELSE '' END AS title
         FROM shop_product_variants v
         JOIN shop_products p ON p.id = v.product_id
         LEFT JOIN shop_inventory_items i ON i.variant_id = v.id
         LEFT JOIN shop_product_localizations le ON le.product_id = p.id AND le.locale = 'en'
         LEFT JOIN shop_product_localizations lt ON lt.product_id = p.id AND lt.locale = 'th'
         WHERE v.id IN (${chunk.map((_, j) => `?${j + 1}`).join(", ")})`,
      )
      .bind(...chunk)
      .all<VariantInfo>();
    for (const v of res.results ?? []) out.set(v.id, v);
  }
  return out;
}

async function checkRefs(
  d1: D1Database,
  input: PoInput,
): Promise<
  | { ok: true; variants: Map<string, VariantInfo>; locationId: string }
  | { ok: false; error: PoError }
> {
  if (input.supplierId) {
    const s = await getSupplier(d1, input.supplierId);
    if (!s) return { ok: false, error: "bad_supplier" };
  }
  const locationId = input.locationId ?? (await fulfilmentLocationId(d1));
  if (!(await isActiveLocation(d1, locationId)))
    return { ok: false, error: "bad_location" };
  const variants = await variantsFor(
    d1,
    input.lines.map((l) => l.variantId),
  );
  for (const l of input.lines) {
    const v = variants.get(l.variantId);
    if (!v) return { ok: false, error: "unknown_variant" };
    if (v.tracked !== 1) return { ok: false, error: "not_tracked" };
  }
  return { ok: true, variants, locationId };
}

function lineStatements(
  d1: D1Database,
  poId: string,
  input: PoInput,
  variants: Map<string, VariantInfo>,
): D1PreparedStatement[] {
  return input.lines.map((l, i) => {
    const v = variants.get(l.variantId)!;
    return d1
      .prepare(
        `INSERT INTO shop_purchase_order_lines (id, purchase_order_id, variant_id, title, sku, qty_ordered, qty_received, unit_cost_satang, position)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8)`,
      )
      .bind(
        `pol_${nanoid(10)}`,
        poId,
        l.variantId,
        v.title,
        v.sku,
        l.qty,
        l.unitCostSatang,
        i,
      );
  });
}

export async function createPurchaseOrder(
  d1: D1Database,
  input: PoInput,
  actorId: string | null,
): Promise<
  { ok: true; order: PurchaseOrderDetail } | { ok: false; error: PoError }
> {
  const refs = await checkRefs(d1, input);
  if (!refs.ok) return refs;
  const id = `po_${nanoid(10)}`;
  const now = new Date().toISOString();
  // Two saves at once can pick the same number; the unique index turns
  // the second into an error, and one retry takes the next number.
  for (let attempt = 0; ; attempt++) {
    const number = await nextNumber(d1);
    try {
      await d1.batch([
        d1
          .prepare(
            `INSERT INTO shop_purchase_orders (id, number, supplier_id, location_id, status, expected_at, currency, reference, notes, created_by, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, 'draft', ?5, ?6, ?7, ?8, ?9, ?10, ?10)`,
          )
          .bind(
            id,
            number,
            input.supplierId,
            refs.locationId,
            input.expectedAt,
            input.currency,
            input.reference,
            input.notes,
            actorId,
            now,
          ),
        ...lineStatements(d1, id, input, refs.variants),
      ]);
      break;
    } catch (err) {
      if (attempt >= 2 || !/UNIQUE/i.test(String(err))) throw err;
    }
  }
  return { ok: true, order: (await getPurchaseOrder(d1, id))! };
}

/**
 * Save changes. A draft can change everything; an open order only its
 * expected date, reference and notes (its lines are what was ordered).
 */
export async function updatePurchaseOrder(
  d1: D1Database,
  id: string,
  input: PoInput,
): Promise<
  | { ok: true; order: PurchaseOrderDetail; before: PurchaseOrderDetail }
  | { ok: false; error: PoError }
> {
  const before = await getPurchaseOrder(d1, id);
  if (!before) return { ok: false, error: "not_found" };
  const now = new Date().toISOString();
  if (before.status === "draft") {
    const refs = await checkRefs(d1, input);
    if (!refs.ok) return refs;
    await d1.batch([
      d1
        .prepare(
          `UPDATE shop_purchase_orders SET supplier_id = ?2, location_id = ?3, expected_at = ?4, currency = ?5,
             reference = ?6, notes = ?7, updated_at = ?8
           WHERE id = ?1 AND status = 'draft'`,
        )
        .bind(
          id,
          input.supplierId,
          refs.locationId,
          input.expectedAt,
          input.currency,
          input.reference,
          input.notes,
          now,
        ),
      d1
        .prepare(
          `DELETE FROM shop_purchase_order_lines WHERE purchase_order_id = ?1`,
        )
        .bind(id),
      ...lineStatements(d1, id, input, refs.variants),
    ]);
  } else if (before.status === "ordered" || before.status === "partial") {
    await d1
      .prepare(
        `UPDATE shop_purchase_orders SET expected_at = ?2, reference = ?3, notes = ?4, updated_at = ?5 WHERE id = ?1`,
      )
      .bind(id, input.expectedAt, input.reference, input.notes, now)
      .run();
  } else {
    return { ok: false, error: "not_editable" };
  }
  return { ok: true, order: (await getPurchaseOrder(d1, id))!, before };
}

export type PoTransition = "ordered" | "closed" | "cancelled";

/** Which moves each status allows. */
export const PO_TRANSITIONS: Record<PoStatus, readonly PoTransition[]> = {
  draft: ["ordered", "cancelled"],
  ordered: ["closed", "cancelled"],
  partial: ["closed"],
  received: ["closed"],
  closed: [],
  cancelled: [],
};

export async function transitionPurchaseOrder(
  d1: D1Database,
  id: string,
  to: PoTransition,
): Promise<
  | { ok: true; order: PurchaseOrderDetail; from: PoStatus }
  | { ok: false; error: PoError }
> {
  const po = await getPurchaseOrder(d1, id);
  if (!po) return { ok: false, error: "not_found" };
  if (!PO_TRANSITIONS[po.status].includes(to))
    return { ok: false, error: "bad_transition" };
  if (to === "ordered") {
    if (po.lines.length === 0) return { ok: false, error: "no_lines" };
    if (!po.supplierId) return { ok: false, error: "supplier_required" };
    if (!(await isActiveLocation(d1, po.locationId)))
      return { ok: false, error: "bad_location" };
  }
  if (to === "cancelled" && po.unitsReceived > 0)
    return { ok: false, error: "bad_transition" };
  const stamp = {
    ordered: "ordered_at",
    closed: "closed_at",
    cancelled: "cancelled_at",
  }[to];
  const now = new Date().toISOString();
  const res = await d1
    .prepare(
      `UPDATE shop_purchase_orders SET status = ?2, ${stamp} = ?3, updated_at = ?3
       WHERE id = ?1 AND status = ?4`,
    )
    .bind(id, to, now, po.status)
    .run();
  if (!res.meta?.changes) return { ok: false, error: "conflict" };
  return {
    ok: true,
    order: (await getPurchaseOrder(d1, id))!,
    from: po.status,
  };
}

export async function deletePurchaseOrder(
  d1: D1Database,
  id: string,
): Promise<
  { ok: true; order: PurchaseOrderDetail } | { ok: false; error: PoError }
> {
  const po = await getPurchaseOrder(d1, id);
  if (!po) return { ok: false, error: "not_found" };
  if (po.status !== "draft") return { ok: false, error: "not_editable" };
  await d1
    .prepare(
      `DELETE FROM shop_purchase_orders WHERE id = ?1 AND status = 'draft'`,
    )
    .bind(id)
    .run();
  return { ok: true, order: po };
}

export type ReceiveLine = { lineId: string; qty: number };

export type ReceivedLine = {
  lineId: string;
  variantId: string;
  sku: string | null;
  qty: number;
  previousOnHand: number;
  onHand: number;
};

/**
 * Receive some or all of an open order at its location. Every line's
 * movement, its new received count, the variant cost, the receipt row
 * and the order status are written in ONE batch: all of it lands or
 * none does. Over-receiving a line is refused.
 */
export async function receivePurchaseOrder(
  d1: D1Database,
  id: string,
  lines: ReceiveLine[],
  opts: {
    note?: string | null;
    actorId: string | null;
    costMethod: CostMethod;
  },
): Promise<
  | {
      ok: true;
      order: PurchaseOrderDetail;
      received: ReceivedLine[];
      units: number;
    }
  | { ok: false; error: PoError }
> {
  const po = await getPurchaseOrder(d1, id);
  if (!po) return { ok: false, error: "not_found" };
  if (po.status !== "ordered" && po.status !== "partial")
    return { ok: false, error: "bad_transition" };
  const byId = new Map(po.lines.map((l) => [l.id, l]));
  const wanted = new Map<string, number>();
  for (const r of lines) {
    if (!Number.isInteger(r.qty) || r.qty < 0 || r.qty > PO_MAX_QTY)
      return { ok: false, error: "bad_line" };
    const line = byId.get(r.lineId);
    if (!line) return { ok: false, error: "bad_line" };
    if (r.qty === 0) continue;
    const total = (wanted.get(line.id) ?? 0) + r.qty;
    if (line.qtyReceived + total > line.qtyOrdered)
      return { ok: false, error: "over_receive" };
    if (!line.receivable) return { ok: false, error: "not_tracked" };
    wanted.set(line.id, total);
  }
  if (wanted.size === 0) return { ok: false, error: "nothing_to_receive" };

  const now = new Date().toISOString();
  const seqRow = await d1
    .prepare(
      `SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM shop_purchase_order_receipts WHERE purchase_order_id = ?1`,
    )
    .bind(id)
    .first<{ seq: number }>();
  const units = [...wanted.values()].reduce((a, b) => a + b, 0);
  const statements: D1PreparedStatement[] = [
    // First, so a second identical receive fails on the unique seq and
    // the whole batch rolls back.
    d1
      .prepare(
        `INSERT INTO shop_purchase_order_receipts (id, purchase_order_id, seq, units, note, actor_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        `por_${nanoid(10)}`,
        id,
        seqRow?.seq ?? 1,
        units,
        opts.note ? String(opts.note).slice(0, 500) : null,
        opts.actorId,
        now,
      ),
  ];
  const index: Array<{ line: PoLine; qty: number; pre: number; post: number }> =
    [];
  const updateCost = po.currency === "THB";
  for (const [lineId, qty] of wanted) {
    const line = byId.get(lineId)!;
    const built = movementStatements(
      d1,
      {
        variantId: line.variantId,
        locationId: po.locationId,
        ensureLevel: true,
        reason: "po_receive",
        refType: "purchase_order",
        refId: po.id,
        note: po.number,
        actorId: opts.actorId,
        change: { delta: qty },
      },
      nanoid(),
      now,
    );
    const offset = statements.length;
    statements.push(...built.statements);
    index.push({
      line,
      qty,
      pre: offset + built.index.pre,
      post: offset + built.index.post,
    });
    statements.push(
      d1
        .prepare(
          `UPDATE shop_purchase_order_lines SET qty_received = qty_received + ?2 WHERE id = ?1 AND purchase_order_id = ?3`,
        )
        .bind(lineId, qty, id),
    );
    if (updateCost && line.unitCostSatang !== null) {
      statements.push(
        opts.costMethod === "last"
          ? d1
              .prepare(
                `UPDATE shop_inventory_items SET cost_satang = ?2 WHERE variant_id = ?1`,
              )
              .bind(line.variantId, line.unitCostSatang)
          : // Moving average over the stock on hand at every location,
            // read AFTER this line's movement (so minus qty is "before").
            d1
              .prepare(
                `UPDATE shop_inventory_items SET cost_satang = CASE
                   WHEN cost_satang IS NULL THEN ?2
                   ELSE CAST(ROUND(
                     (MAX(${ON_HAND_ALL} - ?3, 0) * cost_satang + ?3 * ?2) * 1.0
                     / (MAX(${ON_HAND_ALL} - ?3, 0) + ?3)) AS INTEGER)
                   END
                 WHERE variant_id = ?1`,
              )
              .bind(line.variantId, line.unitCostSatang, qty),
      );
    }
  }
  statements.push(
    d1
      .prepare(
        `UPDATE shop_purchase_orders SET
           status = CASE WHEN EXISTS (SELECT 1 FROM shop_purchase_order_lines
                                      WHERE purchase_order_id = ?1 AND qty_received < qty_ordered)
                         THEN 'partial' ELSE 'received' END,
           received_at = CASE WHEN EXISTS (SELECT 1 FROM shop_purchase_order_lines
                                      WHERE purchase_order_id = ?1 AND qty_received < qty_ordered)
                         THEN received_at ELSE ?2 END,
           updated_at = ?2
         WHERE id = ?1 AND status IN ('ordered', 'partial')`,
      )
      .bind(id, now),
  );
  let results: D1Result<Record<string, unknown>>[];
  try {
    results = (await d1.batch(statements)) as D1Result<
      Record<string, unknown>
    >[];
  } catch (err) {
    // Unique seq (someone else saved a receive first) or the CHECK on
    // qty_received: nothing was written.
    if (/UNIQUE|CHECK/i.test(String(err)))
      return { ok: false, error: "conflict" };
    throw err;
  }
  const received: ReceivedLine[] = index.map((x) => {
    const pre = (results[x.pre]?.results?.[0] ?? { onHand: 0 }) as {
      onHand: number;
    };
    const post = (results[x.post]?.results?.[0] ?? { onHand: 0 }) as {
      onHand: number;
    };
    return {
      lineId: x.line.id,
      variantId: x.line.variantId,
      sku: x.line.sku,
      qty: x.qty,
      previousOnHand: pre.onHand,
      onHand: post.onHand,
    };
  });
  return {
    ok: true,
    order: (await getPurchaseOrder(d1, id))!,
    received,
    units,
  };
}
