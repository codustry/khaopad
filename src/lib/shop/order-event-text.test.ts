import { describe, expect, it } from "vitest";
import { orderEventText } from "./order-event-text";

/** Intl puts a no-break space in some currency output; compare words. */
const text = (message: string | null, locale: "en" | "th") =>
  orderEventText(message, locale).replace(/\s/g, " ");

describe("order timeline text", () => {
  it("translates what the order service writes", () => {
    expect(text("Marked delivered", "th")).toBe("ทำเครื่องหมายว่าส่งถึงแล้ว");
    expect(text("Payment confirmed (THB 561.50 via cod)", "th")).toBe(
      "ยืนยันการชำระเงิน ฿561.50 ผ่าน เก็บเงินปลายทาง",
    );
    expect(text("Shipped via Thailand Post — TH-COD-0018", "th")).toBe(
      "จัดส่งแล้ว: Thailand Post — TH-COD-0018",
    );
    expect(text("Refunded THB 100.00 — ลูกค้าได้รับสินค้าไม่ครบ", "th")).toBe(
      "คืนเงิน ฿100.00 — ลูกค้าได้รับสินค้าไม่ครบ",
    );
    expect(text("Refunded THB 1,898.96 (full)", "th")).toBe(
      "คืนเงิน ฿1,898.96 (เต็มจำนวน)",
    );
  });

  it("uses the baht sign and provider names in English too", () => {
    expect(text("Payment confirmed (THB 561.50 via beam)", "en")).toBe(
      "Payment confirmed: ฿561.50 via Beam",
    );
  });

  it("shows anything it does not know as written", () => {
    expect(text("Called the customer", "th")).toBe("Called the customer");
    expect(text(null, "th")).toBe("");
  });
});

describe("#366 timeline text", () => {
  it("translates staff cancels, COD and slip decisions", () => {
    expect(text("Cancelled by staff", "th")).toBe("พนักงานยกเลิกคำสั่งซื้อ");
    // Older rows had the email in the message; it now has its own column.
    expect(text("Cancelled by staff (a@b.test)", "en")).toBe(
      "Order cancelled by staff",
    );
    expect(text("Cash on delivery not collected: ไม่มีคนรับ", "th")).toBe(
      "เก็บเงินปลายทางไม่สำเร็จ: ไม่มีคนรับ",
    );
    expect(text("Slip approved — ยอดตรง", "th")).toBe(
      "อนุมัติสลิปโอนเงินแล้ว — ยอดตรง",
    );
    expect(text("Slip approved by slipok", "en")).toBe(
      "Transfer slip confirmed by slipok",
    );
    expect(text("Slip rejected — ยอดไม่ตรง", "th")).toBe(
      "ปฏิเสธสลิปโอนเงิน — ยอดไม่ตรง",
    );
    expect(text("Slip approved as unapplied money — paid twice", "en")).toBe(
      "Slip booked as money to refund (order no longer payable) — paid twice",
    );
  });
});
