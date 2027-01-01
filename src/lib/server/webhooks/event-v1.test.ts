import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TONBAB_EVENTS } from "$lib/server/connectors/tonbab";
import { eventV1Body } from "./event-v1";

describe("event_v1: order.tax_invoice_requested (#406)", () => {
  it("is a registered event, so the Tonbab subscription can receive it", () => {
    expect(TONBAB_EVENTS).toContain("order.tax_invoice_requested");
    // The shop plugin registers it at boot (the plugin module loads
    // Svelte icons, so this is a text pin rather than an import).
    const shop = readFileSync(
      new URL("../../../plugins/shop/index.ts", import.meta.url),
      "utf8",
    );
    expect(shop).toContain(
      'registerWebhookEvent("order.tax_invoice_requested")',
    );
  });

  it("has the thin order body: ids and states, no tax details", () => {
    const body = eventV1Body(
      "order.tax_invoice_requested",
      "evt_1",
      "2027-01-01T00:00:00.000Z",
      {
        orderId: "ord_1",
        orderNumber: "KHP-2027-00001",
        channel: "online_store",
        financialStatus: "pending",
        fulfillmentStatus: "unfulfilled",
        totalSatang: 100,
      },
    );
    expect(body).toMatchObject({
      type: "order.tax_invoice_requested",
      data: {
        order_id: "ord_1",
        order_number: "KHP-2027-00001",
        channel: "online_store",
        financial_status: "pending",
        origin_connector: null,
      },
    });
    expect(Object.keys(body.data)).not.toContain("tax_id");
  });
});
