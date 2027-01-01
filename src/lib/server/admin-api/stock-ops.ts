/**
 * Admin API for transfers and stock counts (#368, part 5):
 *
 *   GET    /transfers                      (inventory:read)  ?status=&location=&q=
 *   POST   /transfers                      (inventory:write) creates a draft
 *   GET    /transfers/{id}                 (inventory:read)
 *   PUT    /transfers/{id}, DELETE         (inventory:write)
 *   POST   /transfers/{id}/status          (inventory:write) { "to": "in_transit" | "received" | "cancelled" }
 *   GET    /stock-counts                   (inventory:read)  ?status=&location=
 *   POST   /stock-counts                   (inventory:write) { "location", "scope": { "kind": "all" | "vendor" | "variants", … } }
 *   GET    /stock-counts/{id}              (inventory:read)
 *   PUT    /stock-counts/{id}              (inventory:write) { "lines": [{ "line_id" | "sku" | "variant_id", "counted" }] }
 *   DELETE /stock-counts/{id}              (inventory:write) drafts and cancelled counts
 *   POST   /stock-counts/{id}/apply        (inventory:write)
 *   POST   /stock-counts/{id}/cancel       (inventory:write)
 *
 * Same rules as the admin pages (stock-ops-admin.ts): Tonbab lock,
 * audit, and stock moves as `transfer_out` / `transfer_in` / `count`
 * ledger rows.
 */
import type { BackgroundPlatform } from "$lib/server/background";
import type { ContentProvider } from "$lib/server/content/types";
import {
  applyCount,
  cancelCount,
  moveTransfer,
  removeCount,
  removeTransfer,
  saveCounts,
  saveTransfer,
  startStockCount,
  type CountWriteError,
  type TransferWriteError,
} from "$lib/server/shop/stock-ops-admin";
import {
  getTransfer,
  isTransferStatus,
  listTransfers,
  type Transfer,
  type TransferDetail,
  type TransferTransition,
} from "$plugins/shop/transfers";
import {
  getStockCount,
  isCountStatus,
  listStockCounts,
  type CountEntry,
  type StockCount,
  type StockCountDetail,
} from "$plugins/shop/stock-counts";
import { AdminApiError, type AdminApiErrorCode } from "./errors";

type Key = { id: string; createdBy: string | null };
type ErrorEntry = [number, AdminApiErrorCode, string];

const MANAGED: ErrorEntry = [
  409,
  "conflict",
  "Stock is managed in Tonbab while it is connected. Transfers and counts are read-only here.",
];

const TRANSFER_ERRORS: Record<TransferWriteError, ErrorEntry> = {
  not_found: [404, "not_found", "No such transfer."],
  bad_line: [
    400,
    "invalid_request",
    "Each line needs a variant and a whole qty of 1 or more.",
  ],
  too_many_lines: [400, "invalid_request", "At most 200 lines."],
  duplicate_line: [400, "invalid_request", "A variant appears twice."],
  unknown_variant: [400, "invalid_request", "A line names an unknown variant."],
  not_tracked: [400, "not_tracked", "A line's variant does not track stock."],
  bad_location: [
    400,
    "invalid_request",
    "from and to must be ids of active locations.",
  ],
  same_location: [400, "invalid_request", "from and to must differ."],
  no_lines: [409, "conflict", "Add at least one line before shipping."],
  not_editable: [
    409,
    "conflict",
    "Only a draft can change its lines or be deleted.",
  ],
  bad_transition: [
    409,
    "conflict",
    "This transfer cannot do that in its current status.",
  ],
  short: [
    409,
    "below_zero",
    "The source location does not have enough available stock.",
  ],
  conflict: [
    409,
    "conflict",
    "Someone changed this transfer at the same time. Reload and try again.",
  ],
  managed: MANAGED,
};

const COUNT_ERRORS: Record<CountWriteError, ErrorEntry> = {
  not_found: [404, "not_found", "No such stock count."],
  bad_location: [
    400,
    "invalid_request",
    "location must be the id of an active location.",
  ],
  bad_scope: [
    400,
    "invalid_request",
    'scope.kind must be "all", "vendor" (with vendor) or "variants" (with 1–500 variant_ids).',
  ],
  empty_scope: [400, "invalid_request", "No tracked items match this scope."],
  too_many_lines: [
    400,
    "invalid_request",
    "At most 5000 items per count. Narrow the scope.",
  ],
  bad_line: [
    400,
    "invalid_request",
    "Each line names a line on this count and a whole counted qty of 0 or more (or null).",
  ],
  not_editable: [
    409,
    "conflict",
    "This count is applied or cancelled and can't change.",
  ],
  nothing_counted: [409, "conflict", "Count at least one line first."],
  bad_transition: [
    409,
    "conflict",
    "This count is already applied or cancelled.",
  ],
  conflict: [
    409,
    "conflict",
    "Someone changed this count at the same time. Reload and try again.",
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

export type MoveApiDeps = {
  env: App.Platform["env"];
  content: ContentProvider;
  platform: BackgroundPlatform;
  apiKey: Key;
};

function moveDeps(d: MoveApiDeps) {
  return {
    ...deps(d.env.DB, d.apiKey),
    env: d.env,
    platform: d.platform,
    content: d.content,
  };
}

function limitOf(url: URL): number {
  const raw = Number(url.searchParams.get("limit") ?? 50);
  return Number.isInteger(raw) ? Math.min(Math.max(raw, 1), 200) : 50;
}

async function variantIdForSku(d1: D1Database, sku: string) {
  const v = await d1
    .prepare(`SELECT id FROM shop_product_variants WHERE sku = ?1`)
    .bind(sku.trim())
    .first<{ id: string }>();
  return v?.id ?? null;
}

// ─── Transfers ──────────────────────────────────────────────

function transferSummaryJson(t: Transfer) {
  return {
    id: t.id,
    number: t.number,
    status: t.status,
    from: t.fromLocationId,
    from_name: t.fromLocationName,
    to: t.toLocationId,
    to_name: t.toLocationName,
    reference: t.reference,
    notes: t.notes,
    units: t.units,
    line_count: t.lineCount,
    shipped_at: t.shippedAt,
    received_at: t.receivedAt,
    cancelled_at: t.cancelledAt,
    created_at: t.createdAt,
    updated_at: t.updatedAt,
  };
}

export function transferJson(t: TransferDetail) {
  return {
    ...transferSummaryJson(t),
    lines: t.lines.map((l) => ({
      id: l.id,
      variant_id: l.variantId,
      sku: l.sku,
      title: l.title,
      qty: l.qty,
      qty_shipped: l.qtyShipped,
      qty_received: l.qtyReceived,
      available_at_source: l.availableAtSource,
    })),
    events: t.events.map((e) => ({
      kind: e.kind,
      units: e.units,
      note: e.note,
      created_at: e.createdAt,
    })),
  };
}

export async function listTransfersViaApi(d1: D1Database, url: URL) {
  const status = url.searchParams.get("status") ?? "";
  if (status && status !== "open" && !isTransferStatus(status)) {
    throw new AdminApiError(
      400,
      "invalid_request",
      "status must be open, draft, in_transit, received or cancelled.",
    );
  }
  const rows = await listTransfers(
    d1,
    {
      status: status as Transfer["status"] | "open" | "",
      locationId: url.searchParams.get("location")?.slice(0, 64) || undefined,
      q: url.searchParams.get("q")?.slice(0, 100) || undefined,
    },
    limitOf(url),
  );
  return { data: rows.map(transferSummaryJson) };
}

export async function getTransferViaApi(d1: D1Database, id: string) {
  const t = await getTransfer(d1, id);
  if (!t) fail(TRANSFER_ERRORS, "not_found", { id });
  return transferJson(t);
}

/** Lines may name a variant by `variant_id` or `sku`. */
async function resolveTransferLines(
  d1: D1Database,
  lines: unknown,
): Promise<unknown[] | undefined> {
  if (lines === undefined) return undefined;
  if (!Array.isArray(lines)) fail(TRANSFER_ERRORS, "bad_line");
  const out: unknown[] = [];
  for (const l of lines) {
    if (!l || typeof l !== "object") fail(TRANSFER_ERRORS, "bad_line");
    const o = l as Record<string, unknown>;
    let variantId = typeof o.variant_id === "string" ? o.variant_id : null;
    if (!variantId && typeof o.sku === "string") {
      variantId = await variantIdForSku(d1, o.sku);
      if (!variantId) fail(TRANSFER_ERRORS, "unknown_variant", { sku: o.sku });
    }
    out.push({ variantId, qty: o.qty });
  }
  return out;
}

export async function createTransferViaApi(
  d1: D1Database,
  key: Key,
  input: unknown,
) {
  const b = asBody(input);
  const res = await saveTransfer(deps(d1, key), null, {
    fromLocationId: b.from,
    toLocationId: b.to,
    reference: b.reference,
    notes: b.notes,
    lines: (await resolveTransferLines(d1, b.lines)) ?? [],
  });
  if (!res.ok) fail(TRANSFER_ERRORS, res.error);
  return transferJson(res.transfer);
}

/** Fields left out keep their value. In transit only reference and notes change. */
export async function updateTransferViaApi(
  d1: D1Database,
  key: Key,
  id: string,
  input: unknown,
) {
  const b = asBody(input);
  const t = await getTransfer(d1, id);
  if (!t) fail(TRANSFER_ERRORS, "not_found", { id });
  const keep = <T>(k: string, v: T) => (b[k] !== undefined ? b[k] : v);
  const lines =
    (await resolveTransferLines(d1, b.lines)) ??
    t.lines.map((l) => ({ variantId: l.variantId, qty: l.qty }));
  const res = await saveTransfer(deps(d1, key), id, {
    fromLocationId: keep("from", t.fromLocationId),
    toLocationId: keep("to", t.toLocationId),
    reference: keep("reference", t.reference),
    notes: keep("notes", t.notes),
    lines,
  });
  if (!res.ok) fail(TRANSFER_ERRORS, res.error, { id });
  return transferJson(res.transfer);
}

export async function deleteTransferViaApi(
  d1: D1Database,
  key: Key,
  id: string,
) {
  const res = await removeTransfer(deps(d1, key), id);
  if (!res.ok) fail(TRANSFER_ERRORS, res.error, { id });
  return { id, deleted: true };
}

export async function transitionTransferViaApi(
  d: MoveApiDeps,
  id: string,
  input: unknown,
) {
  const b = asBody(input);
  const to = b.to;
  if (to !== "in_transit" && to !== "received" && to !== "cancelled") {
    throw new AdminApiError(
      400,
      "invalid_request",
      "to must be in_transit, received or cancelled.",
      { field: "to" },
    );
  }
  const res = await moveTransfer(
    moveDeps(d),
    id,
    to as TransferTransition,
    typeof b.note === "string" ? b.note.slice(0, 500) : null,
  );
  if (!res.ok)
    fail(TRANSFER_ERRORS, res.error, {
      id,
      ...(res.lines ? { lines: res.lines } : {}),
    });
  return { ...transferJson(res.transfer), moved_units: res.units };
}

// ─── Stock counts ───────────────────────────────────────────

function countSummaryJson(c: StockCount) {
  return {
    id: c.id,
    number: c.number,
    status: c.status,
    location: c.locationId,
    location_name: c.locationName,
    scope:
      c.scope.kind === "variants"
        ? { kind: "variants", variant_ids: c.scope.variantIds }
        : c.scope,
    notes: c.notes,
    line_count: c.lineCount,
    counted_count: c.countedCount,
    applied_at: c.appliedAt,
    cancelled_at: c.cancelledAt,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
  };
}

export function countJson(c: StockCountDetail) {
  return {
    ...countSummaryJson(c),
    lines: c.lines.map((l) => ({
      id: l.id,
      variant_id: l.variantId,
      sku: l.sku,
      title: l.title,
      expected: l.expected,
      on_hand: l.onHand,
      counted: l.counted,
      // What applying would move now (null until counted), or what it
      // moved once applied.
      variance:
        c.status === "applied"
          ? l.appliedDelta
          : l.counted === null
            ? null
            : l.counted - l.onHand,
    })),
  };
}

export async function listStockCountsViaApi(d1: D1Database, url: URL) {
  const status = url.searchParams.get("status") ?? "";
  if (status && !isCountStatus(status)) {
    throw new AdminApiError(
      400,
      "invalid_request",
      "status must be draft, applied or cancelled.",
    );
  }
  const rows = await listStockCounts(
    d1,
    {
      status: status as StockCount["status"] | "",
      locationId: url.searchParams.get("location")?.slice(0, 64) || undefined,
    },
    limitOf(url),
  );
  return { data: rows.map(countSummaryJson) };
}

export async function getStockCountViaApi(d1: D1Database, id: string) {
  const c = await getStockCount(d1, id);
  if (!c) fail(COUNT_ERRORS, "not_found", { id });
  return countJson(c);
}

export async function createStockCountViaApi(
  d1: D1Database,
  key: Key,
  input: unknown,
) {
  const b = asBody(input);
  const res = await startStockCount(deps(d1, key), {
    locationId: b.location,
    scope: b.scope,
    notes: b.notes,
  });
  if (!res.ok) fail(COUNT_ERRORS, res.error);
  return countJson(res.count);
}

/** Lines name a count line by `line_id`, `variant_id` or `sku`. */
export async function recordStockCountViaApi(
  d1: D1Database,
  key: Key,
  id: string,
  input: unknown,
) {
  const b = asBody(input);
  const c = await getStockCount(d1, id);
  if (!c) fail(COUNT_ERRORS, "not_found", { id });
  if (!Array.isArray(b.lines)) fail(COUNT_ERRORS, "bad_line", { id });
  const entries: CountEntry[] = [];
  for (const raw of b.lines as unknown[]) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const line = c.lines.find(
      (x) =>
        (typeof o.line_id === "string" && x.id === o.line_id) ||
        (typeof o.variant_id === "string" && x.variantId === o.variant_id) ||
        (typeof o.sku === "string" && x.sku !== null && x.sku === o.sku),
    );
    if (!line) fail(COUNT_ERRORS, "bad_line", { id });
    const counted = o.counted === null ? null : Number(o.counted);
    entries.push({ lineId: line.id, counted });
  }
  const res = await saveCounts(
    deps(d1, key),
    id,
    entries,
    typeof b.notes === "string" ? b.notes.slice(0, 2000) : undefined,
  );
  if (!res.ok) fail(COUNT_ERRORS, res.error, { id });
  return countJson(res.count);
}

export async function applyStockCountViaApi(
  d: MoveApiDeps,
  id: string,
  input: unknown,
) {
  const b = input && typeof input === "object" ? asBody(input) : {};
  const res = await applyCount(
    moveDeps(d),
    id,
    typeof b.note === "string" ? b.note.slice(0, 500) : null,
  );
  if (!res.ok) fail(COUNT_ERRORS, res.error, { id });
  return {
    ...countJson(res.count),
    changed_lines: res.changed,
    moved_units: res.units,
  };
}

export async function cancelStockCountViaApi(
  d1: D1Database,
  key: Key,
  id: string,
) {
  const res = await cancelCount(deps(d1, key), id);
  if (!res.ok) fail(COUNT_ERRORS, res.error, { id });
  return countJson(res.count);
}

export async function deleteStockCountViaApi(
  d1: D1Database,
  key: Key,
  id: string,
) {
  const res = await removeCount(deps(d1, key), id);
  if (!res.ok) fail(COUNT_ERRORS, res.error, { id });
  return { id, deleted: true };
}
