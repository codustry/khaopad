import { describe, expect, it } from "vitest";
import {
  cleanPastedHtml,
  isAllowedHref,
  isRichSafe,
  renderedForCompare,
  roundTripMarkdown,
} from "./rich-markdown";
import { readRichMode, RICH_MODE_STORAGE_KEY } from "./rich-mode";

/**
 * The rich editor stores Markdown. A description opened and saved in it
 * must look the same on the storefront: the round trip (Markdown →
 * editor document → Markdown) has to render to the same HTML through
 * `renderMarkdown`, the storefront's own renderer.
 */
const DESCRIPTIONS: Record<string, string> = {
  "Thai product page": `## รายละเอียดสินค้า

กาแฟคั่วกลางจาก**ดอยช้าง** เชียงราย กลิ่นช็อกโกแลตและผลไม้แห้ง *เหมาะกับดริป* และเอสเปรสโซ

### จุดเด่น

- เมล็ดอาราบิก้า 100%
- คั่วสดทุกสัปดาห์
  - ส่งภายใน 3 วันหลังคั่ว
  - บรรจุถุงวาล์วกันอากาศ
- ปลอดสารเคมี

### วิธีชง

1. บดละเอียดปานกลาง 15 กรัม
2. น้ำร้อน 92°C 250 มล.
3. รอ 3 นาที แล้วเสิร์ฟ

![ถุงกาแฟ ดอยช้าง 250 กรัม](/api/media/abc123)

ดูวิธีเก็บรักษาที่ [หน้าคำถามที่พบบ่อย](/th/pages/faq) หรือ[ติดต่อเรา](mailto:hello@example.com)`,

  "English with a spec table": `# Rotary vane pump DRV 40

A quiet, oil-sealed pump for labs and packaging lines.

| Spec | 50 Hz | 60 Hz |
| --- | --- | --- |
| Flow | 40 m³/h | 48 m³/h |
| Ultimate pressure | 0.5 mbar | 0.5 mbar |

> Ships with a **2-year warranty**. See [terms](https://example.com/warranty "Warranty terms").

---

Need a quote? Call [02 123 4567](tel:+6621234567).`,

  "Mixed Thai and English, marks inside list items": `ผ้าฝ้ายออร์แกนิก **Organic cotton** ทอมือ

* ขนาด / Size: 50 × 70 cm
* สี: _ครีม_ (cream)
* ซักเครื่องได้ — machine washable

Code: \`SKU-TH-001\``,

  "Characters Markdown would read as syntax": `ลด 10% * เมื่อซื้อครบ ฿500 และ a_b_c กับ [ไม่ใช่ลิงก์] 2 < 3`,

  "Hard line breaks (address block)": `ร้านข้าวผัดดีไซน์
123 ถนนสุขุมวิท
กรุงเทพฯ 10110`,

  "Code block": 'วิธีฝังวิดีโอ:\n\n```\n<iframe src="…"></iframe>\n```',

  "Plain one-liner": "Hand-poured soy candle, 200 g.",

  Empty: "",
};

describe("rich editor round trip (storefront HTML unchanged)", () => {
  for (const [name, md] of Object.entries(DESCRIPTIONS)) {
    it(name, () => {
      const out = roundTripMarkdown(md);
      expect(renderedForCompare(out)).toBe(renderedForCompare(md));
      expect(isRichSafe(md)).toBe(true);
      // Stable: a second trip writes exactly the same Markdown.
      expect(roundTripMarkdown(out)).toBe(out);
    });
  }

  it("keeps Thai text byte for byte", () => {
    const md = DESCRIPTIONS["Thai product page"];
    const thai = (s: string) => s.match(/[฀-๿]+/g)?.join("|");
    expect(thai(roundTripMarkdown(md))).toBe(thai(md));
  });

  it("keeps image sources and link targets", () => {
    const out = roundTripMarkdown(DESCRIPTIONS["Thai product page"]);
    expect(out).toContain("![ถุงกาแฟ ดอยช้าง 250 กรัม](/api/media/abc123)");
    expect(out).toContain("(/th/pages/faq)");
    expect(out).toContain("(mailto:hello@example.com)");
  });
});

describe("isRichSafe: what must stay in Markdown", () => {
  it.each([
    ["raw inline HTML", "Text with <span>raw html</span> inside"],
    ["raw block HTML", '<div class="note">\n\nHello\n\n</div>'],
    ["underline tag", "<u>sale</u> today"],
    [
      "details/summary",
      "<details><summary>Size guide</summary>S M L</details>",
    ],
  ])("%s → Markdown mode", (_name, md) => {
    expect(isRichSafe(md)).toBe(false);
  });
});

describe("paste cleanup", () => {
  it("strips Word's conditional comments, XML and o:p", () => {
    const word =
      "<html><head><style>p.MsoNormal{margin:0}</style><!--[if gte mso 9]><xml><o:OfficeDocumentSettings/></xml><![endif]--></head>" +
      '<body><p class="MsoNormal">สวัสดี<o:p></o:p></p><!--StartFragment--><p>Two</p></body></html>';
    const out = cleanPastedHtml(word);
    // (class="MsoNormal" stays: ProseMirror keeps no classes.)
    expect(out).not.toMatch(/mso 9|<xml|<o:|<style|StartFragment/i);
    expect(out).toContain("สวัสดี");
    expect(out).toContain("<p>Two</p>");
  });

  it("unwraps Google Docs' wrapper <b>", () => {
    const gdocs =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b"><p dir="ltr"><span style="font-weight:700">Bold</span> text</p></b>';
    const out = cleanPastedHtml(gdocs);
    expect(out).not.toContain("docs-internal-guid");
    expect(out).not.toMatch(/^<b|<meta/);
    expect(out).toContain('<p dir="ltr">');
  });

  it("drops scripts", () => {
    expect(cleanPastedHtml("<p>a</p><script>alert(1)</script>")).toBe(
      "<p>a</p>",
    );
  });
});

describe("links", () => {
  it.each([
    ["/th/pages/faq", true],
    ["https://example.com", true],
    ["mailto:a@example.com", true],
    ["tel:+6621234567", true],
    ["#size", true],
    ["javascript:alert(1)", false],
    ["JaVaScRiPt:alert(1)", false],
    ["data:text/html,x", false],
    ["vbscript:x", false],
    ["", false],
  ])("%s → %s", (url, ok) => {
    expect(isAllowedHref(url)).toBe(ok);
  });

  it("a javascript: link in stored Markdown never reaches the page", () => {
    const md = "[click](javascript:alert(1))";
    expect(renderedForCompare(roundTripMarkdown(md))).not.toContain(
      "javascript:",
    );
  });
});

describe("remembered mode", () => {
  it("defaults to rich; remembers markdown", () => {
    expect(readRichMode(null)).toBe("rich");
    expect(readRichMode({ getItem: () => null })).toBe("rich");
    expect(
      readRichMode({
        getItem: (k) => (k === RICH_MODE_STORAGE_KEY ? "markdown" : null),
      }),
    ).toBe("markdown");
    expect(
      readRichMode({
        getItem: () => {
          throw new Error("blocked");
        },
      }),
    ).toBe("rich");
  });
});
