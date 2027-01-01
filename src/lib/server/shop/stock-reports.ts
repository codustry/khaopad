/**
 * Stock reports (#368, part 6): inventory value and stock movements.
 *
 * Both aggregate or page in SQL, never by loading the ledger:
 *   - Inventory value groups levels with stock by location or vendor:
 *     on hand × the variant's cost. Items without a cost count as ฿0 and
 *     are counted, so the gap is visible.
 *   - Stock movements read `shop_inventory_movements` a page at a time,
 *     newest first, with keyset paging on (created_at, rowid). The date
 *     range uses the `created_at` index; a variant filter uses the
 *     `(variant_id, location_id, created_at)` index. The by-reason
 *     summary is one GROUP BY over the same range. The CSV streams in
 *     pages, capped at MOVEMENT_CSV_MAX rows.
 *
 * Days are Bangkok days. Shared by /admin/reports/stock/*, the Admin API
 * and MCP.
 */
import { toCsv, csvCell } from "$lib/shop/csv";
import {
  isMovementReason,
  type MovementReason,
} from "$plugins/shop/inventory-movements";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MOVEMENT_PAGE_SIZE = 50;
export const MOVEMENT_PAGE_MAX = 200;
export const MOVEMENT_CSV_MAX = 100_000;
const CSV_CHUNK = 500;

// ─── Inventory value ────────────────────────────────────────

export type ValueGroup = "location" | "vendor";

export type ValueRow = {
  /** Location id or vendor; null = no vendor. */
  key: string | null;
  /** Location name (vendor rows repeat the vendor). */
  label: string | null;
  /** Variants with stock in this group. */
  items: number;
  units: number;
  valueSatang: number;
  /** Variants with stock but no cost (counted as ฿0). */
  missingCost: number;
};

export type InventoryValueReport = {
  by: ValueGroup;
  /** Vendor view only: limited to one location. */
  location: string | null;
  rows: ValueRow[];
  totals: Omit<ValueRow, "key" | "label">;
};

export function parseValueGroup(raw: string | null): ValueGroup {
  return raw === "vendor" ? "vendor" : "location";
}

/**
 * Stock worth, grouped. Same scope as Products › Inventory: tracked,
 * active variants of products that are not archived, levels with stock.
 */
export async function buildInventoryValue(
  d1: D1Database,
  opts: { by: ValueGroup; location?: string | null },
): Promise<InventoryValueReport> {
  const location = opts.location ? opts.location.slice(0, 64) : null;
  const from = `FROM shop_inventory_levels l
       JOIN shop_inventory_items i ON i.id = l.item_id AND i.tracked = 1
       JOIN shop_product_variants v ON v.id = i.variant_id AND v.status = 'active'
       JOIN shop_products p ON p.id = v.product_id AND p.status <> 'archived'
       LEFT JOIN shop_locations sl ON sl.id = l.location_id
       WHERE l.on_hand > 0 ${location ? "AND l.location_id = ?1" : ""}`;
  const measures = `COUNT(DISTINCT i.variant_id) AS items,
         SUM(l.on_hand) AS units,
         SUM(l.on_hand * COALESCE(i.cost_satang, 0)) AS valueSatang,
         COUNT(DISTINCT CASE WHEN i.cost_satang IS NULL THEN i.variant_id END) AS missingCost`;
  const group =
    opts.by === "vendor"
      ? `SELECT NULLIF(TRIM(p.vendor), '') AS key, NULLIF(TRIM(p.vendor), '') AS label, ${measures}
         ${from} GROUP BY NULLIF(TRIM(p.vendor), '')`
      : `SELECT l.location_id AS key, sl.name AS label, ${measures}
         ${from} GROUP BY l.location_id`;
  const bind = location ? [location] : [];
  const [rows, totals] = await Promise.all([
    d1
      .prepare(`${group} ORDER BY valueSatang DESC, units DESC, key`)
      .bind(...bind)
      .all<ValueRow>(),
    d1
      .prepare(`SELECT ${measures} ${from}`)
      .bind(...bind)
      .first<Omit<ValueRow, "key" | "label">>(),
  ]);
  const num = (n: number | null | undefined) => Number(n ?? 0);
  return {
    by: opts.by,
    location: opts.by === "vendor" ? location : null,
    rows: (rows.results ?? []).map((r) => ({
      key: r.key,
      label: r.label ?? r.key,
      items: num(r.items),
      units: num(r.units),
      valueSatang: num(r.valueSatang),
      missingCost: num(r.missingCost),
    })),
    totals: {
      items: num(totals?.items),
      units: num(totals?.units),
      valueSatang: num(totals?.valueSatang),
      missingCost: num(totals?.missingCost),
    },
  };
}

export function inventoryValueCsv(
  report: InventoryValueReport,
  labelOf: (r: ValueRow) => string = (r) => r.label ?? "",
): string {
  return toCsv(
    [report.by, "items", "units", "value_thb", "items_without_cost"],
    [
      ...report.rows.map((r) => [
        labelOf(r),
        r.items,
        r.units,
        (r.valueSatang / 100).toFixed(2),
        r.missingCost,
      ]),
      [
        "TOTAL",
        report.totals.items,
        report.totals.units,
        (report.totals.valueSatang / 100).toFixed(2),
        report.totals.missingCost,
      ],
    ],
  );
}

// ─── Stock movements ────────────────────────────────────────

export type MovementFilters = {
  /** YYYY-MM-DD, Bangkok days, inclusive. */
  from: string;
  to: string;
  reason: MovementReason | null;
  location: string | null;
  variantId: string | null;
};

/** Start of a Bangkok day as a UTC ISO string (what the ledger stores). */
export function bangkokDayStart(day: string): string {
  return new Date(`${day}T00:00:00+07:00`).toISOString();
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Today in Bangkok, YYYY-MM-DD. */
export function bangkokToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

/**
 * Filters from a query string. Default range: the last 30 days. A
 * reversed range is swapped; a range over 366 days is cut to 366.
 */
export function parseMovementFilters(
  sp: URLSearchParams,
  now: Date = new Date(),
): Omit<MovementFilters, "variantId"> & { sku: string | null } {
  const today = bangkokToday(now);
  let from = sp.get("from") ?? "";
  let to = sp.get("to") ?? "";
  if (!DATE_RE.test(to)) to = today;
  if (!DATE_RE.test(from)) from = addDays(to, -29);
  if (from > to) [from, to] = [to, from];
  if (from < addDays(to, -365)) from = addDays(to, -365);
  const reason = sp.get("reason");
  const sku = (sp.get("sku") ?? "").trim().slice(0, 64);
  return {
    from,
    to,
    reason: isMovementReason(reason) ? reason : null,
    location: (sp.get("location") ?? "").slice(0, 64) || null,
    sku: sku || null,
  };
}

/** The variant a SKU filter names, or undefined when no variant has it. */
export async function variantIdForSku(
  d1: D1Database,
  sku: string,
): Promise<string | undefined> {
  const r = await d1
    .prepare(`SELECT id FROM shop_product_variants WHERE sku = ?1`)
    .bind(sku)
    .first<{ id: string }>();
  return r?.id;
}

function whereFor(f: MovementFilters): { sql: string; bind: unknown[] } {
  const parts = ["m.created_at >= ?", "m.created_at < ?"];
  const bind: unknown[] = [
    bangkokDayStart(f.from),
    bangkokDayStart(addDays(f.to, 1)),
  ];
  if (f.reason) {
    parts.push("m.reason = ?");
    bind.push(f.reason);
  }
  if (f.location) {
    parts.push("m.location_id = ?");
    bind.push(f.location);
  }
  if (f.variantId) {
    parts.push("m.variant_id = ?");
    bind.push(f.variantId);
  }
  return { sql: parts.join(" AND "), bind };
}

export type MovementReportRow = {
  id: string;
  createdAt: string;
  variantId: string;
  productId: string | null;
  sku: string | null;
  productTitle: string | null;
  /** Null when the product has one variant. */
  variantTitle: string | null;
  locationId: string;
  locationName: string | null;
  delta: number;
  reason: string;
  refType: string | null;
  refId: string | null;
  refLabel: string | null;
  note: string | null;
  actorName: string | null;
};

/** Opaque cursor: `created_at|rowid` of the last row. */
function encodeCursor(createdAt: string, rid: number): string {
  return `${createdAt}|${rid}`;
}
function decodeCursor(
  raw: string | null | undefined,
): { createdAt: string; rid: number } | null {
  if (!raw) return null;
  const i = raw.lastIndexOf("|");
  if (i <= 0) return null;
  const rid = Number(raw.slice(i + 1));
  const createdAt = raw.slice(0, i);
  if (!Number.isInteger(rid) || !createdAt) return null;
  return { createdAt, rid };
}

/**
 * One page of ledger rows, newest first, with names joined for just that
 * page. `nextCursor` is null on the last page.
 */
export async function listMovementReport(
  d1: D1Database,
  f: MovementFilters,
  opts: { locale: string; cursor?: string | null; limit?: number },
): Promise<{ rows: MovementReportRow[]; nextCursor: string | null }> {
  const limit = Math.min(
    Math.max(opts.limit ?? MOVEMENT_PAGE_SIZE, 1),
    MOVEMENT_PAGE_MAX,
  );
  const w = whereFor(f);
  const c = decodeCursor(opts.cursor);
  const keyset = c
    ? " AND (m.created_at < ? OR (m.created_at = ? AND m.rowid < ?))"
    : "";
  const bind = [
    ...w.bind,
    ...(c ? [c.createdAt, c.createdAt, c.rid] : []),
    limit + 1,
    opts.locale,
  ];
  // Plain `?` placeholders, bound in the order they appear.
  const res = await d1
    .prepare(
      `WITH page AS (
         SELECT m.rowid AS rid, m.id, m.variant_id, m.location_id, m.delta, m.reason,
                m.ref_type, m.ref_id, m.note, m.actor_id, m.created_at
         FROM shop_inventory_movements m
         WHERE ${w.sql}${keyset}
         ORDER BY m.created_at DESC, m.rowid DESC
         LIMIT ?
       )
       SELECT page.rid, page.id, page.created_at AS createdAt, page.variant_id AS variantId,
              v.product_id AS productId, v.sku, v.title_cached AS variantTitle,
              COALESCE(lt.title, le.title, p.slug) AS productTitle,
              (SELECT COUNT(*) FROM shop_product_variants s
                WHERE s.product_id = v.product_id AND s.status = 'active') AS siblings,
              page.location_id AS locationId, sl.name AS locationName,
              page.delta, page.reason, page.ref_type AS refType, page.ref_id AS refId,
              COALESCE(o.order_number, po.number, tr.number, sc.number) AS refLabel,
              page.note, u.name AS actorName
       FROM page
       LEFT JOIN shop_product_variants v ON v.id = page.variant_id
       LEFT JOIN shop_products p ON p.id = v.product_id
       LEFT JOIN shop_product_localizations lt ON lt.product_id = p.id AND lt.locale = ?
       LEFT JOIN shop_product_localizations le ON le.product_id = p.id AND le.locale = 'en'
       LEFT JOIN shop_locations sl ON sl.id = page.location_id
       LEFT JOIN users u ON u.id = page.actor_id
       LEFT JOIN shop_orders o ON page.ref_type = 'order' AND o.id = page.ref_id
       LEFT JOIN shop_purchase_orders po ON page.ref_type = 'purchase_order' AND po.id = page.ref_id
       LEFT JOIN shop_stock_transfers tr ON page.ref_type = 'transfer' AND tr.id = page.ref_id
       LEFT JOIN shop_stock_counts sc ON page.ref_type = 'stock_count' AND sc.id = page.ref_id
       ORDER BY page.created_at DESC, page.rid DESC`,
    )
    .bind(...bind)
    .all<
      Omit<MovementReportRow, "variantTitle"> & {
        rid: number;
        variantTitle: string | null;
        siblings: number;
      }
    >();
  const raw = res.results ?? [];
  const more = raw.length > limit;
  const page = more ? raw.slice(0, limit) : raw;
  const last = page.at(-1);
  return {
    rows: page.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      variantId: r.variantId,
      productId: r.productId ?? null,
      sku: r.sku ?? null,
      productTitle: r.productTitle ?? null,
      variantTitle: r.siblings > 1 ? r.variantTitle : null,
      locationId: r.locationId,
      locationName: r.locationName ?? null,
      delta: r.delta,
      reason: r.reason,
      refType: r.refType,
      refId: r.refId,
      refLabel: r.refLabel ?? null,
      note: r.note,
      actorName: r.actorName ?? null,
    })),
    nextCursor: more && last ? encodeCursor(last.createdAt, last.rid) : null,
  };
}

export type MovementSummary = {
  rows: Array<{
    reason: string;
    movements: number;
    unitsIn: number;
    unitsOut: number;
  }>;
  totals: { movements: number; unitsIn: number; unitsOut: number };
};

/** Movements and units in / out per reason over the filters. One query. */
export async function movementSummary(
  d1: D1Database,
  f: MovementFilters,
): Promise<MovementSummary> {
  const w = whereFor(f);
  const res = await d1
    .prepare(
      `SELECT m.reason, COUNT(*) AS movements,
              SUM(CASE WHEN m.delta > 0 THEN m.delta ELSE 0 END) AS unitsIn,
              SUM(CASE WHEN m.delta < 0 THEN -m.delta ELSE 0 END) AS unitsOut
       FROM shop_inventory_movements m
       WHERE ${w.sql}
       GROUP BY m.reason
       ORDER BY movements DESC, m.reason`,
    )
    .bind(...w.bind)
    .all<{
      reason: string;
      movements: number;
      unitsIn: number;
      unitsOut: number;
    }>();
  const rows = (res.results ?? []).map((r) => ({
    reason: r.reason,
    movements: Number(r.movements),
    unitsIn: Number(r.unitsIn ?? 0),
    unitsOut: Number(r.unitsOut ?? 0),
  }));
  return {
    rows,
    totals: rows.reduce(
      (t, r) => ({
        movements: t.movements + r.movements,
        unitsIn: t.unitsIn + r.unitsIn,
        unitsOut: t.unitsOut + r.unitsOut,
      }),
      { movements: 0, unitsIn: 0, unitsOut: 0 },
    ),
  };
}

export const MOVEMENT_CSV_HEADER = [
  "date",
  "sku",
  "product",
  "variant",
  "location",
  "reason",
  "change",
  "reference",
  "note",
  "by",
] as const;

/** "2026-01-31 14:05" in Bangkok time. */
export function bangkokStamp(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return new Date(t + 7 * 3600_000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");
}

function csvLine(r: MovementReportRow): string {
  return [
    bangkokStamp(r.createdAt),
    r.sku,
    r.productTitle,
    r.variantTitle,
    r.locationName ?? r.locationId,
    r.reason,
    r.delta,
    r.refLabel ?? r.refId,
    r.note,
    r.actorName,
  ]
    .map(csvCell)
    .join(",");
}

/**
 * The filtered ledger as CSV, newest first, streamed a page at a time so
 * a long range never sits in memory. Stops after MOVEMENT_CSV_MAX rows.
 */
export function movementCsvStream(
  d1: D1Database,
  f: MovementFilters,
  locale: string,
): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  let cursor: string | null = null;
  let sent = 0;
  let started = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!started) {
        started = true;
        controller.enqueue(
          enc.encode("﻿" + MOVEMENT_CSV_HEADER.join(",") + "\r\n"),
        );
        return;
      }
      const page = await listMovementReport(d1, f, {
        locale,
        cursor,
        limit: Math.min(CSV_CHUNK, MOVEMENT_CSV_MAX - sent),
      }).catch((e) => {
        controller.error(e);
        return null;
      });
      if (!page) return;
      if (page.rows.length) {
        controller.enqueue(
          enc.encode(page.rows.map(csvLine).join("\r\n") + "\r\n"),
        );
        sent += page.rows.length;
      }
      cursor = page.nextCursor;
      if (!cursor || sent >= MOVEMENT_CSV_MAX) controller.close();
    },
  });
}
