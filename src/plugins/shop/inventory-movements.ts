/**
 * Stock movements ledger (#368, part 1).
 *
 * Every change to `shop_inventory_levels.on_hand` goes through
 * `applyMovement()`. It writes the ledger row and the level change in
 * ONE `d1.batch` (a transaction on D1), so the two can never drift:
 *
 *   for every (variant, location): on_hand = SUM(movements.delta)
 *
 * The ledger row is written first, with its delta computed in SQL from
 * the level as it stands inside the transaction. The level update then
 * adds exactly that stored delta. So a clamp (never below zero), a
 * "set to N" or a stale `observed_at` all produce the same number in
 * both places, with no read-then-write race.
 *
 * A delta of zero writes no row. `reserved` is not part of the ledger:
 * a hold never moves stock, so reserve/release stay where they are in
 * inventory.ts. `commitVariantSale` moves stock, so it passes its
 * `reserved` decrement here as `reservedDelta` and both land in the
 * same batch.
 */
import { nanoid } from "nanoid";

export const DEFAULT_LOCATION_ID = "default";

/** Why stock moved. Stored as text; validated here, not by a CHECK. */
export const MOVEMENT_REASONS = [
  "sale",
  "return",
  "refund_restock",
  "adjust_received",
  "adjust_correction",
  "adjust_damaged",
  "adjust_theft",
  "adjust_lost",
  "count",
  "transfer_out",
  "transfer_in",
  "po_receive",
  "pos_sale",
  "sync",
] as const;
export type MovementReason = (typeof MOVEMENT_REASONS)[number];

/** Reasons a person may pick when adjusting stock by hand. */
export const ADJUST_REASONS = [
  "adjust_received",
  "adjust_correction",
  "adjust_damaged",
  "adjust_theft",
  "adjust_lost",
  "count",
] as const satisfies readonly MovementReason[];
export type AdjustReason = (typeof ADJUST_REASONS)[number];

export function isMovementReason(v: unknown): v is MovementReason {
  return (
    typeof v === "string" && (MOVEMENT_REASONS as readonly string[]).includes(v)
  );
}

export function isAdjustReason(v: unknown): v is AdjustReason {
  return (
    typeof v === "string" && (ADJUST_REASONS as readonly string[]).includes(v)
  );
}

/** What a movement points at, for links in the history. */
export type MovementRefType =
  | "order"
  | "external_order"
  | "purchase_order"
  | "transfer"
  | "stock_count"
  | "api_key"
  | "connector"
  | "import"
  | "product";

export type MovementMeta = {
  reason: MovementReason;
  refType?: MovementRefType | null;
  refId?: string | null;
  note?: string | null;
  actorId?: string | null;
};

export type MovementInput = MovementMeta & {
  variantId: string;
  locationId?: string;
  /**
   * How on_hand changes. `delta` adds a signed number; `set` makes it
   * exactly `to` (the ledger row records the difference).
   */
  change: { delta: number } | { set: number };
  /**
   * What to do when a delta would take on_hand below zero:
   *  - `reject` (default): change nothing, `applied: false`.
   *  - `clamp`: stop at zero; the row records only what was taken.
   */
  floor?: "reject" | "clamp";
  /** Also move `reserved` by this much (never below zero). */
  reservedDelta?: number;
  /**
   * External stock master's observation time. Applies only when it is
   * not older than the newest one applied, then stamps it.
   */
  observedAt?: string | null;
  /** Create the level row (at 0) first if it is missing. */
  ensureLevel?: boolean;
};

export type MovementResult = {
  /** False when nothing applied: missing level, below zero or stale. */
  applied: boolean;
  reason?: "no_level" | "below_zero" | "stale_observed_at";
  /** The ledger row written, or null when on_hand did not change. */
  movementId: string | null;
  /** What on_hand actually moved by (0 when nothing moved). */
  delta: number;
  previousOnHand: number;
  previousReserved: number;
  onHand: number;
  reserved: number;
};

const MAX_NOTE = 500;

type LevelRow = { onHand: number; reserved: number };

const LEVEL_SQL = `SELECT l.on_hand AS onHand, l.reserved AS reserved
  FROM shop_inventory_levels l
  JOIN shop_inventory_items i ON i.id = l.item_id
  WHERE i.variant_id = ?1 AND l.location_id = ?2`;

const ITEM_OF = `(SELECT id FROM shop_inventory_items WHERE variant_id = ?2)`;

function assertInt(name: string, n: number): void {
  if (!Number.isInteger(n)) {
    throw new Error(`applyMovement: ${name} must be an integer, got ${n}`);
  }
}

/**
 * The prepared statements for one movement, in batch order. Exposed so
 * a caller can add them to a larger batch of its own; most callers use
 * `applyMovement()`.
 */
export function movementStatements(
  d1: D1Database,
  input: MovementInput,
  movementId: string,
  nowIso: string,
): { statements: D1PreparedStatement[]; index: Record<string, number> } {
  const location = input.locationId ?? DEFAULT_LOCATION_ID;
  if (!isMovementReason(input.reason)) {
    throw new Error(`applyMovement: unknown reason ${String(input.reason)}`);
  }
  const isSet = "set" in input.change;
  const amount = isSet
    ? (input.change as { set: number }).set
    : (input.change as { delta: number }).delta;
  assertInt(isSet ? "set" : "delta", amount);
  if (isSet && amount < 0) {
    throw new Error(`applyMovement: set must be >= 0, got ${amount}`);
  }
  if (input.reservedDelta !== undefined) {
    assertInt("reservedDelta", input.reservedDelta);
  }
  const floor = input.floor ?? "reject";

  // Delta expression, evaluated against the level inside the batch.
  const deltaExpr = isSet
    ? `(?10 - l.on_hand)`
    : floor === "clamp"
      ? `(MAX(l.on_hand + ?10, 0) - l.on_hand)`
      : `?10`;
  const gates: string[] = [];
  if (!isSet && floor === "reject") gates.push(`l.on_hand + ?10 >= 0`);
  if (input.observedAt) {
    gates.push(`(l.observed_at IS NULL OR l.observed_at <= ?11)`);
  }
  const gateSql = gates.map((g) => ` AND ${g}`).join("");

  const statements: D1PreparedStatement[] = [];
  const index: Record<string, number> = {};

  if (input.ensureLevel) {
    statements.push(
      d1
        .prepare(
          `INSERT INTO shop_inventory_levels (item_id, location_id, on_hand, reserved)
           SELECT id, ?1, 0, 0 FROM shop_inventory_items WHERE variant_id = ?2
           ON CONFLICT(item_id, location_id) DO NOTHING`,
        )
        .bind(location, input.variantId),
    );
  }

  index.pre = statements.length;
  statements.push(d1.prepare(LEVEL_SQL).bind(input.variantId, location));

  const note = input.note ? String(input.note).slice(0, MAX_NOTE) : null;
  const insertParams: unknown[] = [
    movementId,
    input.variantId,
    input.reason,
    input.refType ?? null,
    input.refId ?? null,
    note,
    input.actorId ?? null,
    nowIso,
    location,
    amount,
  ];
  if (input.observedAt) insertParams.push(input.observedAt);
  statements.push(
    d1
      .prepare(
        `INSERT INTO shop_inventory_movements
           (id, variant_id, location_id, delta, reason, ref_type, ref_id, note, actor_id, created_at)
         SELECT ?1, i.variant_id, l.location_id, ${deltaExpr}, ?3, ?4, ?5, ?6, ?7, ?8
         FROM shop_inventory_levels l
         JOIN shop_inventory_items i ON i.id = l.item_id
         WHERE i.variant_id = ?2 AND l.location_id = ?9
           AND ${deltaExpr} <> 0${gateSql}`,
      )
      .bind(...insertParams),
  );

  statements.push(
    d1
      .prepare(
        `UPDATE shop_inventory_levels
         SET on_hand = on_hand + (SELECT delta FROM shop_inventory_movements WHERE id = ?1)
         WHERE item_id = ${ITEM_OF} AND location_id = ?3
           AND EXISTS (SELECT 1 FROM shop_inventory_movements WHERE id = ?1)`,
      )
      .bind(movementId, input.variantId, location),
  );

  if (input.reservedDelta) {
    statements.push(
      d1
        .prepare(
          `UPDATE shop_inventory_levels
           SET reserved = MAX(reserved + ?1, 0)
           WHERE item_id = ${ITEM_OF} AND location_id = ?3`,
        )
        .bind(input.reservedDelta, input.variantId, location),
    );
  }

  if (input.observedAt) {
    index.observed = statements.length;
    statements.push(
      d1
        .prepare(
          `UPDATE shop_inventory_levels
           SET observed_at = ?1
           WHERE item_id = ${ITEM_OF} AND location_id = ?3
             AND (observed_at IS NULL OR observed_at <= ?1)
           RETURNING 1 AS ok`,
        )
        .bind(input.observedAt, input.variantId, location),
    );
  }

  index.post = statements.length;
  statements.push(d1.prepare(LEVEL_SQL).bind(input.variantId, location));
  return { statements, index };
}

/**
 * Change on_hand for one variant at one location and record why.
 * Returns the state before and after; never throws for "nothing to
 * do" cases (missing level, below zero, stale), which come back as
 * `applied: false` with a reason.
 */
export async function applyMovement(
  d1: D1Database,
  input: MovementInput,
): Promise<MovementResult> {
  const movementId = nanoid();
  const { statements, index } = movementStatements(
    d1,
    input,
    movementId,
    new Date().toISOString(),
  );
  const results = (await d1.batch(statements)) as D1Result<
    Record<string, unknown>
  >[];
  const pre = (results[index.pre]?.results?.[0] ?? null) as LevelRow | null;
  const post = (results[index.post]?.results?.[0] ?? null) as LevelRow | null;
  if (!pre || !post) {
    return {
      applied: false,
      reason: "no_level",
      movementId: null,
      delta: 0,
      previousOnHand: 0,
      previousReserved: 0,
      onHand: 0,
      reserved: 0,
    };
  }
  const moved = post.onHand - pre.onHand;
  const base = {
    movementId: moved !== 0 ? movementId : null,
    delta: moved,
    previousOnHand: pre.onHand,
    previousReserved: pre.reserved,
    onHand: post.onHand,
    reserved: post.reserved,
  };
  if (input.observedAt && !results[index.observed]?.results?.length) {
    return { applied: false, reason: "stale_observed_at", ...base };
  }
  if (
    "delta" in input.change &&
    (input.floor ?? "reject") === "reject" &&
    pre.onHand + input.change.delta < 0
  ) {
    return { applied: false, reason: "below_zero", ...base };
  }
  return { applied: true, ...base };
}

/**
 * Ledger row for stock a level row is created with (new product or
 * variant). Pair it with the level INSERT in the same batch.
 */
export function openingMovementStatement(
  d1: D1Database,
  args: {
    variantId: string;
    onHand: number;
    locationId?: string;
    actorId?: string | null;
    nowIso?: string;
  },
): D1PreparedStatement | null {
  if (!args.onHand) return null;
  return d1
    .prepare(
      `INSERT INTO shop_inventory_movements
         (id, variant_id, location_id, delta, reason, note, actor_id, created_at)
       VALUES (?1, ?2, ?3, ?4, 'adjust_received', 'Initial stock', ?5, ?6)`,
    )
    .bind(
      nanoid(),
      args.variantId,
      args.locationId ?? DEFAULT_LOCATION_ID,
      args.onHand,
      args.actorId ?? null,
      args.nowIso ?? new Date().toISOString(),
    );
}

export type LedgerMismatch = {
  variantId: string;
  locationId: string;
  onHand: number;
  ledger: number;
};

/**
 * Levels whose on_hand differs from the sum of their movements. Empty
 * when the books balance. Used by tests and by a health check.
 */
export async function ledgerMismatches(
  d1: D1Database,
  limit = 100,
): Promise<LedgerMismatch[]> {
  const rows = await d1
    .prepare(
      `SELECT i.variant_id AS variantId, l.location_id AS locationId,
              l.on_hand AS onHand,
              COALESCE((SELECT SUM(m.delta) FROM shop_inventory_movements m
                        WHERE m.variant_id = i.variant_id
                          AND m.location_id = l.location_id), 0) AS ledger
       FROM shop_inventory_levels l
       JOIN shop_inventory_items i ON i.id = l.item_id
       WHERE l.on_hand <> COALESCE((SELECT SUM(m.delta) FROM shop_inventory_movements m
                        WHERE m.variant_id = i.variant_id
                          AND m.location_id = l.location_id), 0)
       LIMIT ?1`,
    )
    .bind(limit)
    .all<LedgerMismatch>();
  return rows.results ?? [];
}
