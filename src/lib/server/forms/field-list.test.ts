import { describe, expect, it } from "vitest";
import {
  isValidFieldList,
  submissionLocale,
  successMessageFor,
} from "$lib/server/forms";

describe("isValidFieldList", () => {
  it("accepts named, labelled fields", () => {
    expect(
      isValidFieldList([{ name: "consent", kind: "checkbox", label: "ยินยอม" }]),
    ).toBe(true);
  });

  it("rejects a field with a blank label or name", () => {
    expect(
      isValidFieldList([{ name: "checkbox", kind: "checkbox", label: "  " }]),
    ).toBe(false);
    expect(isValidFieldList([{ name: "", kind: "text", label: "ชื่อ" }])).toBe(
      false,
    );
  });
});

describe("successMessageFor", () => {
  it("uses the visitor's language", () => {
    expect(successMessageFor({ en: "Thanks", th: "ขอบคุณ" }, "th")).toBe(
      "ขอบคุณ",
    );
    expect(successMessageFor({ en: "Thanks", th: "ขอบคุณ" }, "en")).toBe(
      "Thanks",
    );
  });

  it("falls back to the other language when only one is set", () => {
    expect(successMessageFor({ th: "ขอบคุณ" }, "en")).toBe("ขอบคุณ");
    expect(successMessageFor({ en: "Thanks" }, "th")).toBe("Thanks");
  });

  it("has a built-in line per language when neither is set", () => {
    expect(successMessageFor({}, "th")).toMatch(/ขอบคุณ/);
    expect(successMessageFor({}, "en")).toMatch(/Thanks/);
  });
});

describe("submissionLocale", () => {
  it("prefers an explicit locale field, then the posting page's path", () => {
    expect(submissionLocale({ locale: "th" }, null, "en")).toBe("th");
    expect(submissionLocale({}, "https://shop.example/th/contact", "en")).toBe(
      "th",
    );
    expect(submissionLocale({}, "not a url", "en")).toBe("en");
  });
});
