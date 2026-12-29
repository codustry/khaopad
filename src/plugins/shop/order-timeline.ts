/**
 * Order timeline helpers (#366).
 *
 * The timeline itself is `shop_order_events` (C2), written by
 * OrderService for every lifecycle change. This module holds the parts
 * that live outside the service:
 *
 *  - `appendOrderEvent`: a best-effort insert for code paths that change
 *    an order without going through OrderService (slip review). Same
 *    contract as OrderService.logEvent: a failed timeline write never
 *    fails the decision that triggered it.
 *  - `actorEmailFor`: who acted, by user id. Staff paths carry a user id
 *    (ledger `created_by`, slip `decided_by`); the timeline shows email.
 *  - `withDerivedEvents`: orders placed before the timeline existed (or
 *    seeded / imported straight into the table) have no rows. Their own
 *    timestamps (created, paid, fulfilled, delivered, refunded,
 *    cancelled) still say what happened and when, so the page shows
 *    those as "recorded on the order" events instead of an empty card.
 *    Nothing is written: derived rows exist only in the read model.
 */
import { nanoid } from "nanoid";
import type { OrderEventKind, ShopOrderEvent } from "./schema-operations";

export async function appendOrderEvent(
  d1: D1Database,
  input: {
    orderId: string;
    kind: OrderEventKind;
    message?: string | null;
    actorEmail?: string | null;
    at?: string;
  },
): Promise<void> {
  try {
    await d1
      .prepare(
        `INSERT INTO shop_order_events (id, order_id, kind, message, actor_email, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
      )
      .bind(
        nanoid(),
        input.orderId,
        input.kind,
        input.message ?? null,
        input.actorEmail ?? null,
        input.at ?? new Date().toISOString(),
      )
      .run();
  } catch (err) {
    console.error(
      `[shop.order] timeline write failed for '${input.kind}' on ${input.orderId}:`,
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * The email of a staff user id, or null for system actors
 * (`system:slip-…`), unknown ids, or a failed lookup.
 */
export async function actorEmailFor(
  d1: D1Database,
  userId: string | null | undefined,
): Promise<string | null> {
  if (!userId || userId.startsWith("system:")) return null;
  try {
    const row = await d1
      .prepare(`SELECT email FROM users WHERE id = ?1`)
      .bind(userId)
      .first<{ email: string }>();
    return row?.email ?? null;
  } catch {
    return null;
  }
}

/** A timeline row; `derived` marks one built from the order's timestamps. */
export type TimelineEvent = ShopOrderEvent & { derived?: boolean };

type OrderStamps = {
  id: string;
  createdAt: string;
  paidAt?: string | null;
  fulfilledAt?: string | null;
  deliveredAt?: string | null;
  refundedAt?: string | null;
  cancelledAt?: string | null;
};

/**
 * Stored events plus one derived event for each order timestamp whose
 * kind has no stored row. Newest first, like listOrderEvents.
 *
 * Kinds are matched loosely on purpose: an order with a stored `paid`
 * row never gets a derived `paid`, whatever the times, so a live order
 * never shows a step twice.
 */
export function withDerivedEvents(
  order: OrderStamps,
  events: ReadonlyArray<ShopOrderEvent>,
): TimelineEvent[] {
  const have = new Set(events.map((e) => e.kind));
  const stamps: Array<[OrderEventKind, string | null | undefined]> = [
    ["created", order.createdAt],
    ["paid", order.paidAt],
    ["fulfilled", order.fulfilledAt],
    ["delivered", order.deliveredAt],
    ["refund", order.refundedAt],
    ["cancelled", order.cancelledAt],
  ];
  const derived: TimelineEvent[] = [];
  // Latest step first, so two steps stamped at the same instant (paid at
  // placing) still read newest first after the stable sort below.
  for (const [kind, at] of stamps.reverse()) {
    if (!at || have.has(kind)) continue;
    // An imported POS order logs `sync` instead of `created`.
    if (kind === "created" && have.has("sync")) continue;
    derived.push({
      id: `derived:${kind}`,
      orderId: order.id,
      kind,
      message: null,
      actorEmail: null,
      createdAt: at,
      derived: true,
    });
  }
  if (derived.length === 0) return [...events];
  const all: TimelineEvent[] = [...events, ...derived];
  return all.sort((a, b) =>
    a.createdAt === b.createdAt
      ? // Same instant: a derived step sorts under the stored ones.
        Number(Boolean(a.derived)) - Number(Boolean(b.derived))
      : a.createdAt < b.createdAt
        ? 1
        : -1,
  );
}
