/**
 * Transfer and stock-count writes for the admin pages, the Admin API
 * and MCP (#368, part 5). One place for the rules every caller shares;
 * the admin role is checked by the caller. This adds:
 *
 *  - the Tonbab lock: while `stockOwner()` reports Tonbab, transfers and
 *    counts are read-only here (Tonbab owns stock);
 *  - an audit row for every write;
 *  - after stock moves: the cache purge, the `inventory.adjusted`
 *    webhook per line and back-in-stock mail where stock went up.
 */
import { logAudit } from "$lib/server/audit";
import { background, type BackgroundPlatform } from "$lib/server/background";
import { stockOwner } from "$lib/server/connectors/tonbab";
import type { ContentProvider } from "$lib/server/content/types";
import { markVariantChanged } from "$lib/server/shop/cache-purge";
import { dispatchEvent } from "$lib/server/webhooks";
import { notifyBackInStock } from "$plugins/shop/back-in-stock";
import {
  createTransfer,
  deleteTransfer,
  parseTransferInput,
  transitionTransfer,
  updateTransfer,
  type TransferDetail,
  type TransferError,
  type TransferTransition,
} from "$plugins/shop/transfers";
import {
  applyStockCount,
  cancelStockCount,
  createStockCount,
  deleteStockCount,
  parseCountScope,
  recordCounts,
  type CountEntry,
  type CountError,
  type StockCountDetail,
} from "$plugins/shop/stock-counts";

export type StockOpsVia = "admin" | "admin_api" | "mcp";

export type StockOpsDeps = {
  d1: D1Database;
  actorId: string | null;
  via: StockOpsVia;
  apiKeyId?: string | null;
};

/** What a step that moves stock also needs: webhooks and mail. */
export type StockMoveDeps = StockOpsDeps & {
  env: App.Platform["env"];
  platform: BackgroundPlatform;
  content: ContentProvider;
};

export type TransferWriteError = TransferError | "managed";
export type CountWriteError = CountError | "managed";

async function locked(d1: D1Database): Promise<boolean> {
  return Boolean(await stockOwner(d1));
}

function meta(deps: StockOpsDeps, extra: Record<string, unknown>) {
  return {
    via: deps.via,
    ...(deps.apiKeyId ? { apiKeyId: deps.apiKeyId } : {}),
    ...extra,
  };
}

type Moved = {
  variantId: string;
  sku: string | null;
  locationId: string;
  delta: number;
  previousOnHand: number;
  onHand: number;
};

/** Cache, webhook and back-in-stock mail for each line that moved. */
function afterMove(
  deps: StockMoveDeps,
  moved: Moved[],
  reason: "transfer_out" | "transfer_in" | "count",
  origin: Record<string, string>,
) {
  const now = new Date().toISOString();
  for (const r of moved) {
    if (r.delta === 0) continue;
    markVariantChanged(r.variantId);
    background(
      deps.platform,
      dispatchEvent(deps.content, {
        event: "inventory.adjusted",
        payload: {
          sku: r.sku,
          variant_id: r.variantId,
          location: r.locationId,
          on_hand: r.onHand,
          previous_on_hand: r.previousOnHand,
          reason,
          origin: { via: deps.via, ...origin },
          updated_at: now,
        },
      }),
    );
    if (r.delta > 0) {
      background(
        deps.platform,
        notifyBackInStock(deps.env, deps.d1, r.variantId),
      );
    }
  }
}

// ─── Transfers ──────────────────────────────────────────────

function transferSummary(t: TransferDetail) {
  return {
    number: t.number,
    status: t.status,
    fromLocationId: t.fromLocationId,
    toLocationId: t.toLocationId,
    lines: t.lines.length,
    units: t.units,
  };
}

/** Create (id null) or save a transfer. */
export async function saveTransfer(
  deps: StockOpsDeps,
  id: string | null,
  raw: Record<string, unknown>,
): Promise<
  | { ok: true; transfer: TransferDetail; created: boolean }
  | { ok: false; error: TransferWriteError }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const parsed = parseTransferInput(raw);
  if (!parsed.ok) return parsed;
  if (id) {
    const res = await updateTransfer(deps.d1, id, parsed.input);
    if (!res.ok) return res;
    await logAudit(
      deps.d1,
      deps.actorId,
      "transfer.updated",
      id,
      meta(deps, {
        ...transferSummary(res.transfer),
        before: transferSummary(res.before),
      }),
    );
    return { ok: true, transfer: res.transfer, created: false };
  }
  const res = await createTransfer(deps.d1, parsed.input, deps.actorId);
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    "transfer.created",
    res.transfer.id,
    meta(deps, transferSummary(res.transfer)),
  );
  return { ok: true, transfer: res.transfer, created: true };
}

export async function removeTransfer(
  deps: StockOpsDeps,
  id: string,
): Promise<{ ok: true } | { ok: false; error: TransferWriteError }> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const res = await deleteTransfer(deps.d1, id);
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    "transfer.deleted",
    id,
    meta(deps, transferSummary(res.transfer)),
  );
  return { ok: true };
}

const TRANSFER_ACTION: Record<TransferTransition, string> = {
  in_transit: "transfer.shipped",
  received: "transfer.received",
  cancelled: "transfer.cancelled",
};

/** Ship, receive or cancel. Stock moves in one batch (transfers.ts). */
export async function moveTransfer(
  deps: StockMoveDeps,
  id: string,
  to: TransferTransition,
  note: string | null = null,
): Promise<
  | { ok: true; transfer: TransferDetail; units: number }
  | { ok: false; error: TransferWriteError; lines?: string[] }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const res = await transitionTransfer(deps.d1, id, to, {
    actorId: deps.actorId,
    note,
  });
  if (!res.ok) return res;
  const units = res.moved.reduce((a, m) => a + Math.abs(m.delta), 0);
  await logAudit(
    deps.d1,
    deps.actorId,
    TRANSFER_ACTION[to],
    id,
    meta(deps, {
      ...transferSummary(res.transfer),
      from: res.from,
      units,
      note,
      lines: res.moved.map((m) => ({
        variantId: m.variantId,
        sku: m.sku,
        location: m.locationId,
        delta: m.delta,
        previousOnHand: m.previousOnHand,
        newOnHand: m.onHand,
      })),
    }),
  );
  afterMove(
    deps,
    res.moved,
    to === "in_transit" ? "transfer_out" : "transfer_in",
    { transfer: res.transfer.number },
  );
  return { ok: true, transfer: res.transfer, units };
}

// ─── Stock counts ───────────────────────────────────────────

function countSummary(c: StockCountDetail) {
  return {
    number: c.number,
    status: c.status,
    locationId: c.locationId,
    scope: c.scope,
    lines: c.lineCount,
    counted: c.countedCount,
  };
}

export async function startStockCount(
  deps: StockOpsDeps,
  raw: { locationId: unknown; scope: unknown; notes?: unknown },
): Promise<
  { ok: true; count: StockCountDetail } | { ok: false; error: CountWriteError }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const scope = parseCountScope(raw.scope);
  if (!scope) return { ok: false, error: "bad_scope" };
  const locationId =
    typeof raw.locationId === "string" ? raw.locationId.trim() : "";
  if (!locationId) return { ok: false, error: "bad_location" };
  const notes =
    typeof raw.notes === "string" && raw.notes.trim()
      ? raw.notes.trim().slice(0, 2000)
      : null;
  const res = await createStockCount(
    deps.d1,
    { locationId, scope, notes },
    deps.actorId,
  );
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    "stock_count.created",
    res.count.id,
    meta(deps, countSummary(res.count)),
  );
  return res;
}

/**
 * Save counted quantities. Not audited per keystroke: the audit row
 * for a count is written when it is applied, with every line.
 */
export async function saveCounts(
  deps: StockOpsDeps,
  id: string,
  entries: CountEntry[],
  notes?: string | null,
): Promise<
  { ok: true; count: StockCountDetail } | { ok: false; error: CountWriteError }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  return recordCounts(deps.d1, id, entries, notes);
}

export async function applyCount(
  deps: StockMoveDeps,
  id: string,
  note: string | null = null,
): Promise<
  | { ok: true; count: StockCountDetail; units: number; changed: number }
  | { ok: false; error: CountWriteError }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const res = await applyStockCount(deps.d1, id, {
    actorId: deps.actorId,
    note,
  });
  if (!res.ok) return res;
  const units = res.applied.reduce((a, l) => a + Math.abs(l.delta), 0);
  await logAudit(
    deps.d1,
    deps.actorId,
    "stock_count.applied",
    id,
    meta(deps, {
      ...countSummary(res.count),
      note,
      changed: res.applied.length,
      lines: res.applied.map((l) => ({
        variantId: l.variantId,
        sku: l.sku,
        delta: l.delta,
        previousOnHand: l.previousOnHand,
        newOnHand: l.onHand,
      })),
    }),
  );
  afterMove(
    deps,
    res.applied.map((l) => ({ ...l, locationId: res.count.locationId })),
    "count",
    { stock_count: res.count.number },
  );
  return {
    ok: true,
    count: res.count,
    units,
    changed: res.applied.length,
  };
}

export async function cancelCount(
  deps: StockOpsDeps,
  id: string,
): Promise<
  { ok: true; count: StockCountDetail } | { ok: false; error: CountWriteError }
> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const res = await cancelStockCount(deps.d1, id, deps.actorId);
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    "stock_count.cancelled",
    id,
    meta(deps, countSummary(res.count)),
  );
  return res;
}

export async function removeCount(
  deps: StockOpsDeps,
  id: string,
): Promise<{ ok: true } | { ok: false; error: CountWriteError }> {
  if (await locked(deps.d1)) return { ok: false, error: "managed" };
  const res = await deleteStockCount(deps.d1, id);
  if (!res.ok) return res;
  await logAudit(
    deps.d1,
    deps.actorId,
    "stock_count.deleted",
    id,
    meta(deps, countSummary(res.count)),
  );
  return { ok: true };
}

/** `entries` as posted by the count page or the API: `[{ lineId, counted }]`. */
export function readCountEntries(raw: unknown): CountEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const out: CountEntry[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") return null;
    const o = e as Record<string, unknown>;
    const lineId = typeof o.lineId === "string" ? o.lineId : null;
    if (!lineId) return null;
    const v = o.counted;
    if (v === null || v === undefined || v === "") {
      out.push({ lineId, counted: null });
      continue;
    }
    const n = typeof v === "string" ? Number(v.trim()) : v;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0) return null;
    out.push({ lineId, counted: n });
  }
  return out;
}
