import { describe, expect, it } from "vitest";
import { capabilityForEvent, connectorAllowsEvent } from "./event-capabilities";

describe("event capabilities (#407)", () => {
  it("order.* needs orders.export; other events need nothing", () => {
    expect(capabilityForEvent("order.paid")).toBe("orders.export");
    expect(capabilityForEvent("order.tax_invoice_requested")).toBe(
      "orders.export",
    );
    expect(capabilityForEvent("product.updated")).toBeNull();
    expect(capabilityForEvent("ping")).toBeNull();
    expect(capabilityForEvent("discount.redeemed")).toBeNull();
  });

  it("gates only when the owner's capabilities are known", () => {
    expect(connectorAllowsEvent(["orders.export"], "order.paid")).toBe(true);
    expect(connectorAllowsEvent(["orders.import"], "order.paid")).toBe(false);
    expect(connectorAllowsEvent([], "ping")).toBe(true);
    expect(connectorAllowsEvent(null, "order.paid")).toBe(true);
    expect(connectorAllowsEvent(undefined, "order.paid")).toBe(true);
  });
});
