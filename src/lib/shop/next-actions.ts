/**
 * Store Home "next actions" (#363 item 2 and "Where to be better" 1).
 *
 * Pure: the loader gathers the facts from our own tables, this decides
 * which cards to show, in which order, and where each one links. No AI,
 * no guesses: every card is a count the owner can open and work through.
 *
 * Order = what costs money first: a shop that cannot take payment, then
 * payments that may be lost, then customers waiting, then stock.
 */

export type NextActionKind =
  | "no_payment_method"
  | "webhook_missing"
  | "slips_to_review"
  | "unpaid_promptpay"
  | "to_fulfil"
  | "refund_due"
  | "out_of_stock"
  | "low_stock"
  | "checkout_dropoff";

export type NextActionTone = "critical" | "attention" | "info";

export type NextAction = {
  kind: NextActionKind;
  tone: NextActionTone;
  /** The number the card leads with. */
  count: number;
  /** Admin path of the filtered screen the card opens. */
  href: string;
  /** Gateway name for `webhook_missing` (beam | stripe). */
  provider?: string;
  /** `checkout_dropoff`: checkouts started and paid in the window. */
  started?: number;
  paid?: number;
};

export type StoreFacts = {
  /** Any way for a buyer to pay is switched on and usable. */
  paymentMethodActive: boolean;
  /**
   * Gateways that had payment attempts in the window but no verified
   * webhook in it. One entry per provider.
   */
  webhookMissing: string[];
  slipsToReview: number;
  /** Unpaid PromptPay orders (QR or direct) placed more than an hour ago. */
  unpaidPromptpay: number;
  toFulfil: number;
  refundDue: number;
  /** Active products nothing of which can be sold (the products "Out" filter). */
  outOfStock: number;
  /** Active products with a variant at 1..threshold (the products "Low" filter). */
  lowStock: number;
  /** Checkout sessions started in the last 7 days; null = no event data. */
  checkoutsStarted: number | null;
  /** Orders placed in the same 7 days that were paid. */
  checkoutsPaid: number;
};

/** Unpaid PromptPay orders older than this get a card. */
export const UNPAID_PROMPTPAY_AFTER_MS = 60 * 60 * 1000;

/**
 * Checkout drop-off rule: at least this many checkouts started in the
 * window, and fewer than half of them paid. Below the floor the ratio is
 * noise (two abandoned carts are not a trend).
 */
export const DROPOFF_MIN_STARTED = 5;
export const DROPOFF_MAX_PAID_RATIO = 0.5;

/** Filtered screen each card opens. */
export const NEXT_ACTION_HREF: Record<NextActionKind, string> = {
  no_payment_method: "/admin/shop/payments",
  // Beam/Stripe health (credentials + last webhook) lives on Credentials,
  // which is super-admin only; admins get Payments instead (see below).
  webhook_missing: "/admin/settings/secrets",
  slips_to_review: "/admin/shop/payments/slips",
  unpaid_promptpay: "/admin/shop/orders?view=unpaid",
  to_fulfil: "/admin/shop/orders?view=unfulfilled",
  refund_due: "/admin/shop/orders?view=refund_due",
  out_of_stock: "/admin/shop/products?status=active&stock=out",
  low_stock: "/admin/shop/products?status=active&stock=low",
  checkout_dropoff: "/admin/shop/orders?view=unpaid&date=7d",
};

export function checkoutDropoff(started: number | null, paid: number): boolean {
  if (started === null || started < DROPOFF_MIN_STARTED) return false;
  return paid / started < DROPOFF_MAX_PAID_RATIO;
}

export function nextActions(
  f: StoreFacts,
  opts: { canManageSecrets: boolean } = { canManageSecrets: false },
): NextAction[] {
  const out: NextAction[] = [];
  const add = (
    kind: NextActionKind,
    tone: NextActionTone,
    count: number,
    extra: Partial<NextAction> = {},
  ) => out.push({ kind, tone, count, href: NEXT_ACTION_HREF[kind], ...extra });

  if (!f.paymentMethodActive) add("no_payment_method", "critical", 0);
  for (const provider of f.webhookMissing) {
    add("webhook_missing", "critical", 0, {
      provider,
      href: opts.canManageSecrets
        ? NEXT_ACTION_HREF.webhook_missing
        : NEXT_ACTION_HREF.no_payment_method,
    });
  }
  if (f.slipsToReview > 0) add("slips_to_review", "attention", f.slipsToReview);
  if (f.unpaidPromptpay > 0)
    add("unpaid_promptpay", "attention", f.unpaidPromptpay);
  if (f.toFulfil > 0) add("to_fulfil", "attention", f.toFulfil);
  if (f.refundDue > 0) add("refund_due", "attention", f.refundDue);
  if (f.outOfStock > 0) add("out_of_stock", "attention", f.outOfStock);
  if (f.lowStock > 0) add("low_stock", "info", f.lowStock);
  if (checkoutDropoff(f.checkoutsStarted, f.checkoutsPaid)) {
    const started = f.checkoutsStarted ?? 0;
    add("checkout_dropoff", "info", Math.max(0, started - f.checkoutsPaid), {
      started,
      paid: f.checkoutsPaid,
    });
  }
  return out;
}
