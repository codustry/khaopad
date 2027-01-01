/**
 * Stock counts (#368, part 5): count what is on the shelf at one
 * location and set on hand to it.
 *
 *   draft (counting) → applied
 *                    ↘ cancelled
 *
 * Starting a count picks a location and a scope (every tracked item,
 * one vendor, or hand-picked items) and copies the lines with on hand
 * as it stands (`expected`). People enter counted quantities, on a
 * phone or a desk, as often as they like. Review shows the difference
 * against on hand NOW. Applying sets on hand to the counted number with
 * a `count` movement per changed line; lines nobody counted stay as
 * they are.
 *
 * Apply is ONE `d1.batch` of set-based statements: the step row in
 * `shop_stock_doc_events` (unique, first, so a double submit books
 * once), missing level rows, one INSERT … SELECT of every ledger row,
 * then one UPDATE of the levels by exactly the stored deltas, the
 * lines' applied delta, and the status. It is the same rule as
 * `applyMovement({ change: { set } })` (delta computed in SQL inside the
 * transaction, the level moved by the stored delta), written per count
 * instead of per line so a count of a few thousand items stays a
 * handful of statements.
 */
import { nanoid } from "nanoid";
import { isActiveLocation } from "./locations";
import {
  docEventsStatement,
  nextDocNumber,
  type StockDocEvent,
} from "./transfers";

export const COUNT_STATUSES = ["draft", "applied", "cancelled"] as const;
export type CountStatus = (typeof COUNT_STATUSES)[number];

export function isCountStatus(v: unknown): v is CountStatus {
  return (
    typeof v === "string" && (COUNT_STATUSES as readonly string[]).includes(v)
  );
}

export const COUNT_MAX_LINES = 5000;
export const COUNT_MAX_PICKED = 500;
export const COUNT_MAX_QTY = 1_000_000;

export type CountScope =
  | { kind: "all" }
  | { kind: "vendor"; vendor: string }
  | { kind: "variants"; variantIds: string[] };

export type CountError =
  | "not_found"
  | "bad_location"
  | "bad_scope"
  | "empty_scope"
  | "too_many_lines"
  | "bad_line"
  | "not_editable"
  | "nothing_counted"
  | "bad_transition"
  | "conflict";

export type CountLine = {
  id: string;
  variantId: string;
  productId: string | null;
  title: string;
  sku: string | null;
  /** On hand when the count started (after apply: just before it). */
  expected: number;
  /** On hand at the location right now. */
  onHand: number;
  counted: number | null;
  appliedDelta: number | null;
};

export type StockCount = {
  id: string;
  number: string;
  locationId: string;
  locationName: string;
  status: CountStatus;
  scope: CountScope;
  notes: string | null;
  createdBy: string | null;
  appliedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  lineCount: number;
  countedCount: number;
};

export type StockCountDetail = StockCount & {
  lines: CountLine[];
  events: StockDocEvent[];
};

function text(v: unknown, max: number): string | null {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  return t ? t.slice(0, max) : null;
}

/** `{ kind, vendor?, variantIds? }` from a form, the API or MCP. */
export function parseCountScope(raw: unknown): CountScope | null {
  if (!raw || typeof raw !== "object") return { kind: "all" };
  const o = raw as Record<string, unknown>;
  const kind = o.kind ?? "all";
  if (kind === "all") return { kind: "all" };
  if (kind === "vendor") {
    const vendor = text(o.vendor, 120);
    return vendor ? { kind: "vendor", vendor } : null;
  }
  if (kind === "variants") {
    const ids = Array.isArray(o.variantIds ?? o.variant_ids)
      ? ((o.variantIds ?? o.variant_ids) as unknown[])
      : [];
    const clean = [
      ...new Set(
        ids.map((v) => text(v, 64)).filter((v): v is string => Boolean(v)),
      ),
    ];
    if (clean.length === 0 || clean.length > COUNT_MAX_PICKED) return null;
    return { kind: "variants", variantIds: clean };
  }
  return null;
}

type CountRow = {
  id: string;
  number: string;
  location_id: string;
  location_name: string | null;
  status: string;
  scope_json: string;
  notes: string | null;
  created_by: string | null;
  applied_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  line_count: number | null;
  counted_count: number | null;
};

const COUNT_SELECT = `SELECT c.*, loc.name AS location_name,
    (SELECT COUNT(*) FROM shop_stock_count_lines WHERE count_id = c.id) AS line_count,
    (SELECT COUNT(*) FROM shop_stock_count_lines WHERE count_id = c.id AND counted IS NOT NULL) AS counted_count
  FROM shop_stock_counts c
  LEFT JOIN shop_locations loc ON loc.id = c.location_id`;

function toCount(r: CountRow): StockCount {
  let scope: CountScope = { kind: "all" };
  try {
    scope = parseCountScope(JSON.parse(r.scope_json)) ?? { kind: "all" };
  } catch {
    // keep "all"
  }
  return {
    id: r.id,
    number: r.number,
    locationId: r.location_id,
    locationName: r.location_name ?? r.location_id,
    status: isCountStatus(r.status) ? r.status : "draft",
    scope,
    notes: r.notes,
    createdBy: r.created_by,
    appliedAt: r.applied_at,
    cancelledAt: r.cancelled_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lineCount: r.line_count ?? 0,
    countedCount: r.counted_count ?? 0,
  };
}

export type CountListQuery = {
  status?: CountStatus | "";
  locationId?: string;
  q?: string;
};

export async function listStockCounts(
  d1: D1Database,
  query: CountListQuery = {},
  limit = 2000,
): Promise<StockCount[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (query.status) {
    binds.push(query.status);
    where.push(`c.status = ?${binds.length}`);
  }
  if (query.locationId) {
    binds.push(query.locationId);
    where.push(`c.location_id = ?${binds.length}`);
  }
  if (query.q) {
    binds.push(`%${query.q.replace(/[%_]/g, "")}%`);
    where.push(
      `(c.number LIKE ?${binds.length} OR c.notes LIKE ?${binds.length})`,
    );
  }
  binds.push(limit);
  const res = await d1
    .prepare(
      `${COUNT_SELECT}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
       ORDER BY c.created_at DESC, c.number DESC LIMIT ?${binds.length}`,
    )
    .bind(...binds)
    .all<CountRow>();
  return (res.results ?? []).map(toCount);
}

export async function getStockCount(
  d1: D1Database,
  id: string,
): Promise<StockCountDetail | null> {
  const [head, lines, events] = await d1.batch([
    d1.prepare(`${COUNT_SELECT} WHERE c.id = ?1`).bind(id),
    d1
      .prepare(
        `SELECT cl.id, cl.variant_id AS variantId, v.product_id AS productId,
                cl.title, cl.sku, cl.expected, cl.counted, cl.applied_delta AS appliedDelta,
                COALESCE((SELECT l.on_hand FROM shop_inventory_levels l
                          JOIN shop_inventory_items i ON i.id = l.item_id
                          WHERE i.variant_id = cl.variant_id AND l.location_id = c.location_id), 0) AS onHand
         FROM shop_stock_count_lines cl
         JOIN shop_stock_counts c ON c.id = cl.count_id
         LEFT JOIN shop_product_variants v ON v.id = cl.variant_id
         WHERE cl.count_id = ?1
         ORDER BY cl.position, cl.rowid`,
      )
      .bind(id),
    docEventsStatement(d1, "stock_count", id),
  ]);
  const row = head.results?.[0] as CountRow | undefined;
  if (!row) return null;
  return {
    ...toCount(row),
    lines: (lines.results ?? []) as CountLine[],
    events: (events.results ?? []) as StockDocEvent[],
  };
}

/** Tracked, active variants with a title, for a scope. */
const SCOPE_FROM = `FROM shop_product_variants v
  JOIN shop_inventory_items i ON i.variant_id = v.id AND i.tracked = 1
  JOIN shop_products p ON p.id = v.product_id AND p.status <> 'archived'
  LEFT JOIN shop_product_localizations lt ON lt.product_id = p.id AND lt.locale = 'th'
  LEFT JOIN shop_product_localizations le ON le.product_id = p.id AND le.locale = 'en'
  LEFT JOIN shop_inventory_levels l ON l.item_id = i.id AND l.location_id = ?2
  WHERE v.status = 'active'`;

const TITLE_SQL = `COALESCE(le.title, lt.title, p.slug)
  || CASE WHEN (SELECT COUNT(*) FROM shop_product_variants s WHERE s.product_id = v.product_id AND s.status = 'active') > 1
          AND v.title_cached IS NOT NULL AND v.title_cached <> ''
     THEN ' · ' || v.title_cached ELSE '' END`;

function scopeWhere(scope: CountScope): { sql: string; binds: unknown[] } {
  if (scope.kind === "vendor")
    return { sql: ` AND p.vendor = ?3`, binds: [scope.vendor] };
  if (scope.kind === "variants")
    return {
      sql: ` AND v.id IN (${scope.variantIds.map((_, i) => `?${i + 3}`).join(", ")})`,
      binds: scope.variantIds,
    };
  return { sql: "", binds: [] };
}

/** How many lines a scope would give at a location. */
export async function scopeSize(
  d1: D1Database,
  locationId: string,
  scope: CountScope,
): Promise<number> {
  const w = scopeWhere(scope);
  const r = await d1
    .prepare(`SELECT COUNT(*) AS n ${SCOPE_FROM}${w.sql} AND ?1 = ?1`)
    .bind("x", locationId, ...w.binds)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

export async function createStockCount(
  d1: D1Database,
  input: { locationId: string; scope: CountScope; notes: string | null },
  actorId: string | null,
): Promise<
  { ok: true; count: StockCountDetail } | { ok: false; error: CountError }
> {
  if (!(await isActiveLocation(d1, input.locationId)))
    return { ok: false, error: "bad_location" };
  const size = await scopeSize(d1, input.locationId, input.scope);
  if (size === 0) return { ok: false, error: "empty_scope" };
  if (size > COUNT_MAX_LINES) return { ok: false, error: "too_many_lines" };
  const id = `sc_${nanoid(10)}`;
  const now = new Date().toISOString();
  const w = scopeWhere(input.scope);
  for (let attempt = 0; ; attempt++) {
    const number = await nextDocNumber(d1, "shop_stock_counts", "SC");
    try {
      await d1.batch([
        d1
          .prepare(
            `INSERT INTO shop_stock_counts (id, number, location_id, status, scope_json, notes, created_by, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'draft', ?4, ?5, ?6, ?7, ?7)`,
          )
          .bind(
            id,
            number,
            input.locationId,
            JSON.stringify(input.scope),
            input.notes,
            actorId,
            now,
          ),
        // One statement however big the scope. Lines copy on hand now.
        d1
          .prepare(
            `INSERT INTO shop_stock_count_lines (id, count_id, variant_id, title, sku, expected, position)
             SELECT 'scl_' || lower(hex(randomblob(6))), ?1, v.id, ${TITLE_SQL}, v.sku,
                    COALESCE(l.on_hand, 0),
                    ROW_NUMBER() OVER (ORDER BY ${TITLE_SQL} COLLATE NOCASE, v.position)
             ${SCOPE_FROM}${w.sql}`,
          )
          .bind(id, input.locationId, ...w.binds),
      ]);
      break;
    } catch (err) {
      if (attempt >= 2 || !/UNIQUE/i.test(String(err))) throw err;
    }
  }
  return { ok: true, count: (await getStockCount(d1, id))! };
}

export type CountEntry = { lineId: string; counted: number | null };

/**
 * Save counted quantities (null clears a line). Only while counting.
 * Lines not named keep their value, so two people can count different
 * shelves of the same count.
 */
export async function recordCounts(
  d1: D1Database,
  id: string,
  entries: CountEntry[],
  notes?: string | null,
): Promise<
  { ok: true; count: StockCountDetail } | { ok: false; error: CountError }
> {
  const c = await getStockCount(d1, id);
  if (!c) return { ok: false, error: "not_found" };
  if (c.status !== "draft") return { ok: false, error: "not_editable" };
  if (entries.length > COUNT_MAX_LINES)
    return { ok: false, error: "too_many_lines" };
  const lineIds = new Set(c.lines.map((l) => l.id));
  for (const e of entries) {
    if (!lineIds.has(e.lineId)) return { ok: false, error: "bad_line" };
    if (
      e.counted !== null &&
      (!Number.isInteger(e.counted) ||
        e.counted < 0 ||
        e.counted > COUNT_MAX_QTY)
    )
      return { ok: false, error: "bad_line" };
  }
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  // One UPDATE per 40 entries (a CASE over line ids) keeps big saves
  // to a few statements.
  for (let i = 0; i < entries.length; i += 40) {
    const chunk = entries.slice(i, i + 40);
    const binds: unknown[] = [id];
    const cases = chunk
      .map((e) => {
        binds.push(e.lineId, e.counted);
        return `WHEN ?${binds.length - 1} THEN ?${binds.length}`;
      })
      .join(" ");
    const ids = chunk.map((_, j) => `?${2 + j * 2}`).join(", ");
    statements.push(
      d1
        .prepare(
          `UPDATE shop_stock_count_lines SET counted = CASE id ${cases} END
           WHERE count_id = ?1 AND id IN (${ids})
             AND EXISTS (SELECT 1 FROM shop_stock_counts WHERE id = ?1 AND status = 'draft')`,
        )
        .bind(...binds),
    );
  }
  statements.push(
    notes === undefined
      ? d1
          .prepare(
            `UPDATE shop_stock_counts SET updated_at = ?2 WHERE id = ?1 AND status = 'draft'`,
          )
          .bind(id, now)
      : d1
          .prepare(
            `UPDATE shop_stock_counts SET notes = ?3, updated_at = ?2 WHERE id = ?1 AND status = 'draft'`,
          )
          .bind(id, now, notes),
  );
  await d1.batch(statements);
  return { ok: true, count: (await getStockCount(d1, id))! };
}

/** One applied line: what moved at the count's location. */
export type AppliedLine = {
  variantId: string;
  sku: string | null;
  delta: number;
  previousOnHand: number;
  onHand: number;
};

/**
 * Set on hand to the counted number for every counted line, as `count`
 * movements. Lines already matching write nothing.
 */
export async function applyStockCount(
  d1: D1Database,
  id: string,
  opts: { actorId: string | null; note?: string | null },
): Promise<
  | { ok: true; count: StockCountDetail; applied: AppliedLine[] }
  | { ok: false; error: CountError }
> {
  const c = await getStockCount(d1, id);
  if (!c) return { ok: false, error: "not_found" };
  if (c.status !== "draft") return { ok: false, error: "bad_transition" };
  if (c.countedCount === 0) return { ok: false, error: "nothing_counted" };
  if (!(await isActiveLocation(d1, c.locationId)))
    return { ok: false, error: "bad_location" };
  const now = new Date().toISOString();
  const note = opts.note ? String(opts.note).slice(0, 500) : null;
  const counted = `cl.count_id = ?1 AND cl.counted IS NOT NULL`;
  const levelOf = `(SELECT l.on_hand FROM shop_inventory_levels l
      JOIN shop_inventory_items i ON i.id = l.item_id
      WHERE i.variant_id = cl.variant_id AND l.location_id = ?2)`;
  // This count's ledger row for a line's variant.
  const movementOf = (variantCol: string) =>
    `(SELECT m.delta FROM shop_inventory_movements m
      WHERE m.ref_type = 'stock_count' AND m.ref_id = ?1
        AND m.variant_id = ${variantCol} AND m.location_id = ?2)`;
  try {
    await d1.batch([
      d1
        .prepare(
          `INSERT INTO shop_stock_doc_events (id, doc_type, doc_id, step, kind, units, note, actor_id, created_at)
           VALUES (?1, 'stock_count', ?2, 'draft', 'applied', ?3, ?4, ?5, ?6)`,
        )
        .bind(`sde_${nanoid(10)}`, id, c.countedCount, note, opts.actorId, now),
      // Level rows for counted items the location never held.
      d1
        .prepare(
          `INSERT INTO shop_inventory_levels (item_id, location_id, on_hand, reserved)
           SELECT i.id, ?2, 0, 0 FROM shop_stock_count_lines cl
           JOIN shop_inventory_items i ON i.variant_id = cl.variant_id
           WHERE ${counted}
           ON CONFLICT(item_id, location_id) DO NOTHING`,
        )
        .bind(id, c.locationId),
      // Remember on hand just before, for the record.
      d1
        .prepare(
          `UPDATE shop_stock_count_lines AS cl SET expected = COALESCE(${levelOf}, 0)
           WHERE ${counted}`,
        )
        .bind(id, c.locationId),
      // One ledger row per line whose count differs, delta read in SQL.
      d1
        .prepare(
          `INSERT INTO shop_inventory_movements
             (id, variant_id, location_id, delta, reason, ref_type, ref_id, note, actor_id, created_at)
           SELECT 'mv_' || lower(hex(randomblob(8))), cl.variant_id, ?2, cl.counted - l.on_hand,
                  'count', 'stock_count', ?1, ?3, ?4, ?5
           FROM shop_stock_count_lines cl
           JOIN shop_inventory_items i ON i.variant_id = cl.variant_id
           JOIN shop_inventory_levels l ON l.item_id = i.id AND l.location_id = ?2
           WHERE ${counted} AND cl.counted <> l.on_hand`,
        )
        .bind(id, c.locationId, c.number, opts.actorId, now),
      // Move each level by exactly the delta its ledger row stored.
      d1
        .prepare(
          `UPDATE shop_inventory_levels AS lv
           SET on_hand = on_hand + COALESCE((SELECT m.delta FROM shop_inventory_movements m
                 JOIN shop_inventory_items i ON i.variant_id = m.variant_id
                 WHERE m.ref_type = 'stock_count' AND m.ref_id = ?1
                   AND i.id = lv.item_id AND m.location_id = ?2), 0)
           WHERE lv.location_id = ?2
             AND lv.item_id IN (SELECT i.id FROM shop_stock_count_lines cl
                                JOIN shop_inventory_items i ON i.variant_id = cl.variant_id
                                WHERE ${counted})`,
        )
        .bind(id, c.locationId),
      d1
        .prepare(
          `UPDATE shop_stock_count_lines AS cl
           SET applied_delta = COALESCE(${movementOf("cl.variant_id")}, 0)
           WHERE ${counted}`,
        )
        .bind(id, c.locationId),
      d1
        .prepare(
          `UPDATE shop_stock_counts SET status = 'applied', applied_at = ?2, updated_at = ?2
           WHERE id = ?1 AND status = 'draft'`,
        )
        .bind(id, now),
    ]);
  } catch (err) {
    if (/UNIQUE/i.test(String(err))) return { ok: false, error: "conflict" };
    throw err;
  }
  const after = (await getStockCount(d1, id))!;
  const applied: AppliedLine[] = after.lines
    .filter((l) => l.counted !== null && (l.appliedDelta ?? 0) !== 0)
    .map((l) => ({
      variantId: l.variantId,
      sku: l.sku,
      delta: l.appliedDelta ?? 0,
      previousOnHand: l.expected,
      onHand: l.expected + (l.appliedDelta ?? 0),
    }));
  return { ok: true, count: after, applied };
}

export async function cancelStockCount(
  d1: D1Database,
  id: string,
  actorId: string | null,
): Promise<
  { ok: true; count: StockCountDetail } | { ok: false; error: CountError }
> {
  const c = await getStockCount(d1, id);
  if (!c) return { ok: false, error: "not_found" };
  if (c.status !== "draft") return { ok: false, error: "bad_transition" };
  const now = new Date().toISOString();
  try {
    await d1.batch([
      d1
        .prepare(
          `INSERT INTO shop_stock_doc_events (id, doc_type, doc_id, step, kind, units, actor_id, created_at)
           VALUES (?1, 'stock_count', ?2, 'draft', 'cancelled', 0, ?3, ?4)`,
        )
        .bind(`sde_${nanoid(10)}`, id, actorId, now),
      d1
        .prepare(
          `UPDATE shop_stock_counts SET status = 'cancelled', cancelled_at = ?2, updated_at = ?2
           WHERE id = ?1 AND status = 'draft'`,
        )
        .bind(id, now),
    ]);
  } catch (err) {
    if (/UNIQUE/i.test(String(err))) return { ok: false, error: "conflict" };
    throw err;
  }
  return { ok: true, count: (await getStockCount(d1, id))! };
}

/** A cancelled count can be deleted; an applied one stays (the ledger links to it). */
export async function deleteStockCount(
  d1: D1Database,
  id: string,
): Promise<
  { ok: true; count: StockCountDetail } | { ok: false; error: CountError }
> {
  const c = await getStockCount(d1, id);
  if (!c) return { ok: false, error: "not_found" };
  if (c.status === "applied") return { ok: false, error: "not_editable" };
  await d1.batch([
    d1
      .prepare(
        `DELETE FROM shop_stock_doc_events WHERE doc_type = 'stock_count' AND doc_id = ?1`,
      )
      .bind(id),
    d1
      .prepare(
        `DELETE FROM shop_stock_counts WHERE id = ?1 AND status <> 'applied'`,
      )
      .bind(id),
  ]);
  return { ok: true, count: c };
}
