/**
 * Which connector capability an outgoing event needs (#407).
 *
 * A connector's webhook subscription only receives an event when the
 * connector has the capability that names it switched on. Kept free of
 * imports so the webhook dispatcher can use it without pulling in the
 * connector framework.
 *
 * - `order.*` needs `orders.export` ("Sends web orders to this system").
 *
 * Other events are not gated here: `product.*` and `inventory.*` are
 * governed by `products.sync` / `inventory.sync` on the inbound side,
 * and `ping`, `connector.*` and `discount.*` belong to the pairing
 * itself.
 */
export function capabilityForEvent(event: string): string | null {
  if (event.startsWith("order.")) return "orders.export";
  return null;
}

/**
 * Whether a connector-owned subscription may receive `event`.
 * `capabilities` null means the owner is unknown (no connector row):
 * nothing is gated, as before.
 */
export function connectorAllowsEvent(
  capabilities: readonly string[] | null | undefined,
  event: string,
): boolean {
  const needed = capabilityForEvent(event);
  if (!needed || !capabilities) return true;
  return capabilities.includes(needed);
}
