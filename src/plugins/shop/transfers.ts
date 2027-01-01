/**
 * Stock transfers between locations (#368, part 5).
 *
 *   draft → in_transit → received
 *        ↘ cancelled  ↙ (in transit: the stock goes back to the source)
 *
 * Shipping writes one `transfer_out` movement per line at the source,
 * receiving one `transfer_in` per line at the destination. Each step is
 * ONE `d1.batch`: a step row in `shop_stock_doc_events` (unique per
 * transfer and the status it leaves, written first, so a double submit
 * books once), the `movementStatements()` of every line, each line's
 * shipped or received count (read from the ledger row, NOT NULL, so a
 * line the source can't cover fails the whole batch), then the status. All of it lands or
 * none does, and the ledger stays balanced.
 *
 * While a transfer is in transit its units are on hand nowhere; they
 * show as Incoming at the destination on Products › Inventory.
 *
 * Rules about who may do this (admin role, the Tonbab lock, audit) live
 * in $lib/server/shop/stock-ops-admin.ts.
 */
import { nanoid } from "nanoid";
import { movementStatements } from "./inventory-movements";
import { isActiveLocation } from "./locations";
import { variantsFor, type VariantInfo } from "./purchase-orders";

export const TRANSFER_STATUSES = [
  "draft",
  "in_transit",
  "received",
  "cancelled",
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export function isTransferStatus(v: unknown): v is TransferStatus {
  return (
    typeof v === "string" &&
    (TRANSFER_STATUSES as readonly string[]).includes(v)
  );
}

export const TRANSFER_MAX_LINES = 200;
export const TRANSFER_MAX_QTY = 1_000_000;

export type TransferLineInput = { variantId: string; qty: number };

export type TransferInput = {
  fromLocationId: string;
  toLocationId: string;
  reference: string | null;
  notes: string | null;
  lines: TransferLineInput[];
};

export type TransferError =
  | "not_found"
  | "bad_line"
  | "too_many_lines"
  | "duplicate_line"
  | "unknown_variant"
  | "not_tracked"
  | "bad_location"
  | "same_location"
  | "no_lines"
  | "not_editable"
  | "bad_transition"
  | "short"
  | "conflict";

export type TransferLine = {
  id: string;
  variantId: string;
  productId: string | null;
  title: string;
  sku: string | null;
  qty: number;
  qtyShipped: number;
  qtyReceived: number;
  /** Available (on hand − committed) at the source right now. */
  availableAtSource: number;
};

export type StockDocEvent = {
  id: string;
  kind: string;
  units: number;
  note: string | null;
  actorName: string | null;
  createdAt: string;
};

export type Transfer = {
  id: string;
  number: string;
  fromLocationId: string;
  fromLocationName: string;
  toLocationId: string;
  toLocationName: string;
  status: TransferStatus;
  reference: string | null;
  notes: string | null;
  createdBy: string | null;
  shippedAt: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  units: number;
  lineCount: number;
};

export type TransferDetail = Transfer & {
  lines: TransferLine[];
  events: StockDocEvent[];
};

function text(v: unknown, max: number): string | null {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  return t ? t.slice(0, max) : null;
}

/**
 * Validates raw fields. `lines` is an array of `{ variantId|variant_id,
 * qty }`. Pure: whether variants and locations exist is checked when
 * saving.
 */
export function parseTransferInput(
  raw: Record<string, unknown>,
): { ok: true; input: TransferInput } | { ok: false; error: TransferError } {
  const from = text(raw.fromLocationId, 64);
  const to = text(raw.toLocationId, 64);
  if (!from || !to) return { ok: false, error: "bad_location" };
  if (from === to) return { ok: false, error: "same_location" };
  const rawLines = raw.lines;
  if (!Array.isArray(rawLines)) return { ok: false, error: "bad_line" };
  if (rawLines.length > TRANSFER_MAX_LINES)
    return { ok: false, error: "too_many_lines" };
  const lines: TransferLineInput[] = [];
  const seen = new Set<string>();
  for (const l of rawLines) {
    if (!l || typeof l !== "object") return { ok: false, error: "bad_line" };
    const o = l as Record<string, unknown>;
    const variantId = text(o.variantId ?? o.variant_id, 64);
    const qty = typeof o.qty === "string" ? Number(o.qty.trim()) : o.qty;
    if (
      !variantId ||
      typeof qty !== "number" ||
      !Number.isInteger(qty) ||
      qty < 1 ||
      qty > TRANSFER_MAX_QTY
    )
      return { ok: false, error: "bad_line" };
    if (seen.has(variantId)) return { ok: false, error: "duplicate_line" };
    seen.add(variantId);
    lines.push({ variantId, qty });
  }
  return {
    ok: true,
    input: {
      fromLocationId: from,
      toLocationId: to,
      reference: text(raw.reference, 120),
      notes: text(raw.notes, 2000),
      lines,
    },
  };
}

type TransferRow = {
  id: string;
  number: string;
  from_location_id: string;
  from_name: string | null;
  to_location_id: string;
  to_name: string | null;
  status: string;
  reference: string | null;
  notes: string | null;
  created_by: string | null;
  shipped_at: string | null;
  received_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  units: number | null;
  line_count: number | null;
};

const TRANSFER_SELECT = `SELECT t.*, lf.name AS from_name, lt.name AS to_name,
    (SELECT COALESCE(SUM(qty), 0) FROM shop_stock_transfer_lines WHERE transfer_id = t.id) AS units,
    (SELECT COUNT(*) FROM shop_stock_transfer_lines WHERE transfer_id = t.id) AS line_count
  FROM shop_stock_transfers t
  LEFT JOIN shop_locations lf ON lf.id = t.from_location_id
  LEFT JOIN shop_locations lt ON lt.id = t.to_location_id`;

function toTransfer(r: TransferRow): Transfer {
  return {
    id: r.id,
    number: r.number,
    fromLocationId: r.from_location_id,
    fromLocationName: r.from_name ?? r.from_location_id,
    toLocationId: r.to_location_id,
    toLocationName: r.to_name ?? r.to_location_id,
    status: isTransferStatus(r.status) ? r.status : "draft",
    reference: r.reference,
    notes: r.notes,
    createdBy: r.created_by,
    shippedAt: r.shipped_at,
    receivedAt: r.received_at,
    cancelledAt: r.cancelled_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    units: r.units ?? 0,
    lineCount: r.line_count ?? 0,
  };
}

export type TransferListQuery = {
  status?: TransferStatus | "open" | "";
  locationId?: string;
  q?: string;
};

export async function listTransfers(
  d1: D1Database,
  query: TransferListQuery = {},
  limit = 2000,
): Promise<Transfer[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (query.status === "open") {
    where.push(`t.status IN ('draft', 'in_transit')`);
  } else if (query.status) {
    binds.push(query.status);
    where.push(`t.status = ?${binds.length}`);
  }
  if (query.locationId) {
    binds.push(query.locationId);
    where.push(
      `(t.from_location_id = ?${binds.length} OR t.to_location_id = ?${binds.length})`,
    );
  }
  if (query.q) {
    binds.push(`%${query.q.replace(/[%_]/g, "")}%`);
    const n = binds.length;
    where.push(
      `(t.number LIKE ?${n} OR t.reference LIKE ?${n}
        OR EXISTS (SELECT 1 FROM shop_stock_transfer_lines tl WHERE tl.transfer_id = t.id AND (tl.sku LIKE ?${n} OR tl.title LIKE ?${n})))`,
    );
  }
  binds.push(limit);
  const res = await d1
    .prepare(
      `${TRANSFER_SELECT}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
       ORDER BY t.created_at DESC, t.number DESC LIMIT ?${binds.length}`,
    )
    .bind(...binds)
    .all<TransferRow>();
  return (res.results ?? []).map(toTransfer);
}

/** Step rows of a transfer or count, newest first. */
export function docEventsStatement(
  d1: D1Database,
  docType: "transfer" | "stock_count",
  id: string,
): D1PreparedStatement {
  return d1
    .prepare(
      `SELECT e.id, e.kind, e.units, e.note, u.name AS actorName, e.created_at AS createdAt
       FROM shop_stock_doc_events e
       LEFT JOIN users u ON u.id = e.actor_id
       WHERE e.doc_type = ?1 AND e.doc_id = ?2
       ORDER BY e.created_at DESC, e.rowid DESC`,
    )
    .bind(docType, id);
}

export async function getTransfer(
  d1: D1Database,
  id: string,
): Promise<TransferDetail | null> {
  const [head, lines, events] = await d1.batch([
    d1.prepare(`${TRANSFER_SELECT} WHERE t.id = ?1`).bind(id),
    d1
      .prepare(
        `SELECT tl.id, tl.variant_id AS variantId, v.product_id AS productId,
                tl.title, tl.sku, tl.qty, tl.qty_shipped AS qtyShipped, tl.qty_received AS qtyReceived,
                COALESCE((SELECT l.on_hand - l.reserved FROM shop_inventory_levels l
                          JOIN shop_inventory_items i ON i.id = l.item_id
                          WHERE i.variant_id = tl.variant_id AND l.location_id = t.from_location_id), 0) AS availableAtSource
         FROM shop_stock_transfer_lines tl
         JOIN shop_stock_transfers t ON t.id = tl.transfer_id
         LEFT JOIN shop_product_variants v ON v.id = tl.variant_id
         WHERE tl.transfer_id = ?1
         ORDER BY tl.position, tl.rowid`,
      )
      .bind(id),
    docEventsStatement(d1, "transfer", id),
  ]);
  const row = head.results?.[0] as TransferRow | undefined;
  if (!row) return null;
  return {
    ...toTransfer(row),
    lines: (lines.results ?? []) as TransferLine[],
    events: (events.results ?? []) as StockDocEvent[],
  };
}

/** Units in transit, per `variantId:toLocationId`. */
export async function inTransitByLevel(
  d1: D1Database,
): Promise<Map<string, number>> {
  const res = await d1
    .prepare(
      `SELECT tl.variant_id AS variantId, t.to_location_id AS locationId,
              SUM(tl.qty_shipped - tl.qty_received) AS qty
       FROM shop_stock_transfer_lines tl
       JOIN shop_stock_transfers t ON t.id = tl.transfer_id
       WHERE t.status = 'in_transit' AND tl.qty_received < tl.qty_shipped
       GROUP BY tl.variant_id, t.to_location_id`,
    )
    .all<{ variantId: string; locationId: string; qty: number }>();
  return new Map(
    (res.results ?? []).map((r) => [`${r.variantId}:${r.locationId}`, r.qty]),
  );
}

/** Next number in a `PREFIX-0001` series of one table. */
export async function nextDocNumber(
  d1: D1Database,
  table: "shop_stock_transfers" | "shop_stock_counts",
  prefix: "TR" | "SC",
): Promise<string> {
  const r = await d1
    .prepare(
      `SELECT COALESCE(MAX(CAST(SUBSTR(number, ${prefix.length + 2}) AS INTEGER)), 0) + 1 AS n
       FROM ${table} WHERE number LIKE '${prefix}-%'`,
    )
    .first<{ n: number }>();
  return `${prefix}-${String(r?.n ?? 1).padStart(4, "0")}`;
}

async function checkRefs(
  d1: D1Database,
  input: TransferInput,
): Promise<
  | { ok: true; variants: Map<string, VariantInfo> }
  | { ok: false; error: TransferError }
> {
  if (
    !(await isActiveLocation(d1, input.fromLocationId)) ||
    !(await isActiveLocation(d1, input.toLocationId))
  )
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
  return { ok: true, variants };
}

function lineStatements(
  d1: D1Database,
  transferId: string,
  input: TransferInput,
  variants: Map<string, VariantInfo>,
): D1PreparedStatement[] {
  return input.lines.map((l, i) => {
    const v = variants.get(l.variantId)!;
    return d1
      .prepare(
        `INSERT INTO shop_stock_transfer_lines (id, transfer_id, variant_id, title, sku, qty, position)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        `trl_${nanoid(10)}`,
        transferId,
        l.variantId,
        v.title,
        v.sku,
        l.qty,
        i,
      );
  });
}

export async function createTransfer(
  d1: D1Database,
  input: TransferInput,
  actorId: string | null,
): Promise<
  { ok: true; transfer: TransferDetail } | { ok: false; error: TransferError }
> {
  const refs = await checkRefs(d1, input);
  if (!refs.ok) return refs;
  const id = `tr_${nanoid(10)}`;
  const now = new Date().toISOString();
  // Two saves at once can pick the same number; one retry takes the next.
  for (let attempt = 0; ; attempt++) {
    const number = await nextDocNumber(d1, "shop_stock_transfers", "TR");
    try {
      await d1.batch([
        d1
          .prepare(
            `INSERT INTO shop_stock_transfers (id, number, from_location_id, to_location_id, status, reference, notes, created_by, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, 'draft', ?5, ?6, ?7, ?8, ?8)`,
          )
          .bind(
            id,
            number,
            input.fromLocationId,
            input.toLocationId,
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
  return { ok: true, transfer: (await getTransfer(d1, id))! };
}

/** A draft changes everything; later only the reference and notes. */
export async function updateTransfer(
  d1: D1Database,
  id: string,
  input: TransferInput,
): Promise<
  | { ok: true; transfer: TransferDetail; before: TransferDetail }
  | { ok: false; error: TransferError }
> {
  const before = await getTransfer(d1, id);
  if (!before) return { ok: false, error: "not_found" };
  const now = new Date().toISOString();
  if (before.status === "draft") {
    const refs = await checkRefs(d1, input);
    if (!refs.ok) return refs;
    await d1.batch([
      d1
        .prepare(
          `UPDATE shop_stock_transfers SET from_location_id = ?2, to_location_id = ?3, reference = ?4, notes = ?5, updated_at = ?6
           WHERE id = ?1 AND status = 'draft'`,
        )
        .bind(
          id,
          input.fromLocationId,
          input.toLocationId,
          input.reference,
          input.notes,
          now,
        ),
      d1
        .prepare(`DELETE FROM shop_stock_transfer_lines WHERE transfer_id = ?1`)
        .bind(id),
      ...lineStatements(d1, id, input, refs.variants),
    ]);
  } else if (before.status === "in_transit") {
    await d1
      .prepare(
        `UPDATE shop_stock_transfers SET reference = ?2, notes = ?3, updated_at = ?4 WHERE id = ?1`,
      )
      .bind(id, input.reference, input.notes, now)
      .run();
  } else {
    return { ok: false, error: "not_editable" };
  }
  return { ok: true, transfer: (await getTransfer(d1, id))!, before };
}

export async function deleteTransfer(
  d1: D1Database,
  id: string,
): Promise<
  { ok: true; transfer: TransferDetail } | { ok: false; error: TransferError }
> {
  const t = await getTransfer(d1, id);
  if (!t) return { ok: false, error: "not_found" };
  if (t.status !== "draft") return { ok: false, error: "not_editable" };
  await d1
    .prepare(
      `DELETE FROM shop_stock_transfers WHERE id = ?1 AND status = 'draft'`,
    )
    .bind(id)
    .run();
  return { ok: true, transfer: t };
}

export type TransferTransition = "in_transit" | "received" | "cancelled";

export const TRANSFER_TRANSITIONS: Record<
  TransferStatus,
  readonly TransferTransition[]
> = {
  draft: ["in_transit", "cancelled"],
  in_transit: ["received", "cancelled"],
  received: [],
  cancelled: [],
};

/** One line's stock before and after a step, at one location. */
export type MovedLine = {
  variantId: string;
  sku: string | null;
  locationId: string;
  delta: number;
  previousOnHand: number;
  onHand: number;
};

export type TransitionResult =
  | {
      ok: true;
      transfer: TransferDetail;
      from: TransferStatus;
      moved: MovedLine[];
    }
  | { ok: false; error: TransferError; lines?: string[] };

/**
 * Ship (draft → in transit), receive (in transit → received) or cancel.
 * Cancelling in transit puts the stock back at the source.
 */
export async function transitionTransfer(
  d1: D1Database,
  id: string,
  to: TransferTransition,
  opts: { actorId: string | null; note?: string | null },
): Promise<TransitionResult> {
  const t = await getTransfer(d1, id);
  if (!t) return { ok: false, error: "not_found" };
  if (!TRANSFER_TRANSITIONS[t.status].includes(to))
    return { ok: false, error: "bad_transition" };
  const now = new Date().toISOString();

  if (to === "in_transit") {
    if (t.lines.length === 0) return { ok: false, error: "no_lines" };
    if (
      !(await isActiveLocation(d1, t.fromLocationId)) ||
      !(await isActiveLocation(d1, t.toLocationId))
    )
      return { ok: false, error: "bad_location" };
    const short = t.lines
      .filter((l) => l.availableAtSource < l.qty)
      .map((l) => l.sku ?? l.title);
    if (short.length) return { ok: false, error: "short", lines: short };
  }

  // Which movement each line writes, and where.
  const kind =
    to === "in_transit"
      ? "shipped"
      : to === "received"
        ? "received"
        : "cancelled";
  // A draft has nothing out yet: cancelling it moves no stock.
  const lines = t.status === "draft" && to === "cancelled" ? [] : t.lines;
  const plan = lines
    .map((l) => {
      if (to === "in_transit")
        return {
          line: l,
          location: t.fromLocationId,
          delta: -l.qty,
          reason: "transfer_out" as const,
          column: "qty_shipped",
          sign: -1,
        };
      const qty = l.qtyShipped - l.qtyReceived;
      return {
        line: l,
        location: to === "received" ? t.toLocationId : t.fromLocationId,
        delta: qty,
        reason: "transfer_in" as const,
        column: to === "received" ? "qty_received" : null,
        sign: 1,
      };
    })
    .filter((p) => p.delta !== 0);
  const units = plan.reduce((a, p) => a + Math.abs(p.delta), 0);

  const statements: D1PreparedStatement[] = [
    // First. Unique per transfer and the status it leaves, so a second
    // submit (or receive and cancel at once) fails here and the whole
    // batch rolls back.
    d1
      .prepare(
        `INSERT INTO shop_stock_doc_events (id, doc_type, doc_id, step, kind, units, note, actor_id, created_at)
         VALUES (?1, 'transfer', ?2, ?8, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        `sde_${nanoid(10)}`,
        id,
        kind,
        units,
        opts.note ? String(opts.note).slice(0, 500) : null,
        opts.actorId,
        now,
        t.status,
      ),
  ];
  if (to === "in_transit") {
    // A level row at the destination (at 0), so the Inventory page can
    // show the units as Incoming there while they travel.
    for (const l of t.lines) {
      statements.push(
        d1
          .prepare(
            `INSERT INTO shop_inventory_levels (item_id, location_id, on_hand, reserved)
             SELECT id, ?1, 0, 0 FROM shop_inventory_items WHERE variant_id = ?2
             ON CONFLICT(item_id, location_id) DO NOTHING`,
          )
          .bind(t.toLocationId, l.variantId),
      );
    }
  }
  const index: Array<{
    p: (typeof plan)[number];
    pre: number;
    post: number;
  }> = [];
  for (const p of plan) {
    const movementId = nanoid();
    const built = movementStatements(
      d1,
      {
        variantId: p.line.variantId,
        locationId: p.location,
        ensureLevel: p.delta > 0,
        reason: p.reason,
        refType: "transfer",
        refId: t.id,
        note: t.number,
        actorId: opts.actorId,
        change: { delta: p.delta },
      },
      movementId,
      now,
    );
    const offset = statements.length;
    statements.push(...built.statements);
    index.push({
      p,
      pre: offset + built.index.pre,
      post: offset + built.index.post,
    });
    if (p.column) {
      // NULL when the movement was not written (not enough stock): the
      // NOT NULL column then fails the batch and nothing lands.
      statements.push(
        d1
          .prepare(
            `UPDATE shop_stock_transfer_lines
             SET ${p.column} = ${p.column} + (SELECT ${p.sign} * delta FROM shop_inventory_movements WHERE id = ?2)
             WHERE id = ?1`,
          )
          .bind(p.line.id, movementId),
      );
    }
  }
  const stamp = {
    in_transit: "shipped_at",
    received: "received_at",
    cancelled: "cancelled_at",
  }[to];
  statements.push(
    d1
      .prepare(
        `UPDATE shop_stock_transfers SET status = ?2, ${stamp} = ?3, updated_at = ?3
         WHERE id = ?1 AND status = ?4`,
      )
      .bind(id, to, now, t.status),
  );
  let results: D1Result<Record<string, unknown>>[];
  try {
    results = (await d1.batch(statements)) as D1Result<
      Record<string, unknown>
    >[];
  } catch (err) {
    const msg = String(err);
    if (/UNIQUE/i.test(msg)) return { ok: false, error: "conflict" };
    if (/NOT NULL|CHECK/i.test(msg)) return { ok: false, error: "short" };
    throw err;
  }
  const moved: MovedLine[] = index.map((x) => {
    const pre = (results[x.pre]?.results?.[0] ?? { onHand: 0 }) as {
      onHand: number;
    };
    const post = (results[x.post]?.results?.[0] ?? { onHand: 0 }) as {
      onHand: number;
    };
    return {
      variantId: x.p.line.variantId,
      sku: x.p.line.sku,
      locationId: x.p.location,
      delta: post.onHand - pre.onHand,
      previousOnHand: pre.onHand,
      onHand: post.onHand,
    };
  });
  return {
    ok: true,
    transfer: (await getTransfer(d1, id))!,
    from: t.status,
    moved,
  };
}
