import { describe, expect, it } from "vitest";
import {
  NEXT_ACTION_HREF,
  checkoutDropoff,
  nextActions,
  type StoreFacts,
} from "./next-actions";

const calm: StoreFacts = {
  paymentMethodActive: true,
  webhookMissing: [],
  slipsToReview: 0,
  unpaidPromptpay: 0,
  toFulfil: 0,
  refundDue: 0,
  outOfStock: 0,
  lowStock: 0,
  checkoutsStarted: 0,
  checkoutsPaid: 0,
};

describe("nextActions (#363)", () => {
  it("shows nothing for a shop with nothing to do", () => {
    expect(nextActions(calm)).toEqual([]);
  });

  it("orders cards by what costs money first", () => {
    const kinds = nextActions({
      paymentMethodActive: false,
      webhookMissing: ["beam"],
      slipsToReview: 2,
      unpaidPromptpay: 1,
      toFulfil: 4,
      refundDue: 1,
      outOfStock: 3,
      lowStock: 5,
      checkoutsStarted: 10,
      checkoutsPaid: 1,
    }).map((a) => a.kind);
    expect(kinds).toEqual([
      "no_payment_method",
      "webhook_missing",
      "slips_to_review",
      "unpaid_promptpay",
      "to_fulfil",
      "refund_due",
      "out_of_stock",
      "low_stock",
      "checkout_dropoff",
    ]);
  });

  it("links every card to its filtered screen", () => {
    const [fulfil] = nextActions({ ...calm, toFulfil: 3 });
    expect(fulfil).toMatchObject({
      kind: "to_fulfil",
      count: 3,
      tone: "attention",
      href: "/admin/shop/orders?view=unfulfilled",
    });
    expect(NEXT_ACTION_HREF.slips_to_review).toBe("/admin/shop/payments/slips");
    expect(NEXT_ACTION_HREF.low_stock).toBe(
      "/admin/shop/products?status=active&stock=low",
    );
    expect(NEXT_ACTION_HREF.out_of_stock).toBe(
      "/admin/shop/products?status=active&stock=out",
    );
    expect(NEXT_ACTION_HREF.unpaid_promptpay).toBe(
      "/admin/shop/orders?view=unpaid",
    );
  });

  it("sends admins to Payments and super admins to Credentials for a webhook", () => {
    const facts = { ...calm, webhookMissing: ["beam", "stripe"] };
    const admin = nextActions(facts, { canManageSecrets: false });
    expect(admin.map((a) => [a.provider, a.href])).toEqual([
      ["beam", "/admin/shop/payments"],
      ["stripe", "/admin/shop/payments"],
    ]);
    const owner = nextActions(facts, { canManageSecrets: true });
    expect(owner[0].href).toBe("/admin/settings/secrets");
    expect(owner.every((a) => a.tone === "critical")).toBe(true);
  });

  it("flags checkout drop-off only above the floor and under half paid", () => {
    expect(checkoutDropoff(null, 0)).toBe(false);
    expect(checkoutDropoff(4, 0)).toBe(false);
    expect(checkoutDropoff(5, 2)).toBe(true);
    expect(checkoutDropoff(10, 5)).toBe(false);
    const [card] = nextActions({
      ...calm,
      checkoutsStarted: 8,
      checkoutsPaid: 2,
    });
    expect(card).toMatchObject({
      kind: "checkout_dropoff",
      count: 6,
      started: 8,
      paid: 2,
      href: "/admin/shop/orders?view=unpaid&date=7d",
    });
  });

  it("never shows a negative drop-off count", () => {
    // Paid orders can outnumber tracked sessions (consent off for some).
    expect(checkoutDropoff(5, 9)).toBe(false);
  });
});
