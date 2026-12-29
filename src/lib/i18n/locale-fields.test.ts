import { describe, expect, it } from "vitest";
import {
  localeDisplayName,
  localeGroupState,
  orderLocales,
  parseLocaleList,
  readLocaleMap,
  resolveLocaleText,
  toLocaleMap,
} from "./locale-fields";

function fd(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

describe("parseLocaleList", () => {
  it("trims, lower-cases, dedupes and drops junk", () => {
    expect(parseLocaleList(" en, TH ,de,,d,en, pt-BR, x y")).toEqual([
      "en",
      "th",
      "de",
      "pt-br",
    ]);
  });
});

describe("orderLocales", () => {
  it("puts Thai first, then the default, then configured order", () => {
    expect(orderLocales(["en", "th", "zh", "de", "ru"], "en")).toEqual([
      "th",
      "en",
      "zh",
      "de",
      "ru",
    ]);
    expect(orderLocales(["en", "zh", "de"], "de")).toEqual(["de", "en", "zh"]);
  });
});

describe("readLocaleMap", () => {
  const five = ["en", "th", "zh", "de", "ru"];

  it("reads one field per supported locale (5 locales)", () => {
    const form = fd({
      hero_title_en: " Hello ",
      hero_title_th: "สวัสดี",
      hero_title_zh: "你好",
      hero_title_de: "Hallo",
      hero_title_ru: "Привет",
    });
    expect(readLocaleMap(form, "hero_title", five)).toEqual({
      en: "Hello",
      th: "สวัสดี",
      zh: "你好",
      de: "Hallo",
      ru: "Привет",
    });
  });

  it("a posted blank clears that locale; all blank returns undefined", () => {
    const form = fd({ hero_title_en: "", hero_title_th: "" });
    expect(
      readLocaleMap(form, "hero_title", ["en", "th"], { en: "Old", th: "เก่า" }),
    ).toBeUndefined();
  });

  it("keeps stored locales the form did not show", () => {
    // `fr` was removed from supportedLocales; `de` is supported but its
    // field was not posted. Both keep their stored copy.
    const form = fd({ hero_title_en: "New", hero_title_th: "" });
    expect(
      readLocaleMap(form, "hero_title", ["en", "th", "de"], {
        en: "Old",
        th: "เก่า",
        de: "Alt",
        fr: "Ancien",
      }),
    ).toEqual({ en: "New", de: "Alt", fr: "Ancien" });
  });

  it("ignores fields for locales that are not offered", () => {
    const form = fd({ hero_title_en: "Hi", hero_title_xx: "forged" });
    expect(readLocaleMap(form, "hero_title", ["en", "th"])).toEqual({
      en: "Hi",
    });
  });

  it("round-trips a legacy {en, th} value unchanged", () => {
    const stored = { en: "Hello", th: "สวัสดี" };
    const form = fd({ hero_title_en: "Hello", hero_title_th: "สวัสดี" });
    expect(readLocaleMap(form, "hero_title", ["en", "th"], stored)).toEqual(
      stored,
    );
    // …and the same legacy value under a 5-locale site with the new
    // fields left blank.
    const form5 = fd({
      hero_title_en: "Hello",
      hero_title_th: "สวัสดี",
      hero_title_zh: "",
      hero_title_de: "",
      hero_title_ru: "",
    });
    expect(readLocaleMap(form5, "hero_title", five, stored)).toEqual(stored);
  });

  it("caps length when asked", () => {
    const form = fd({ x_en: "abcdef" });
    expect(
      readLocaleMap(form, "x", ["en"], undefined, { maxLength: 3 }),
    ).toEqual({ en: "abc" });
  });
});

describe("toLocaleMap / resolveLocaleText / localeGroupState", () => {
  it("drops non-string and blank values", () => {
    expect(toLocaleMap({ en: "a", th: "", de: 3 })).toEqual({ en: "a" });
    expect(toLocaleMap(null)).toEqual({});
    expect(toLocaleMap(["a"])).toEqual({});
  });

  it("resolves the visitor's text through the fallback chain", () => {
    const map = { en: "Hello", th: "สวัสดี" };
    expect(resolveLocaleText(map, "th")).toEqual({ text: "สวัสดี", from: "th" });
    expect(resolveLocaleText(map, "de")).toEqual({ text: "Hello", from: "en" });
    expect(resolveLocaleText({ th: "x" }, "de")).toBeNull();
  });

  it("reports per-locale state across a field group", () => {
    const title = { en: "Hi", th: "สวัสดี" };
    const sub = { en: "Sub" };
    expect(localeGroupState([title, sub], "en")).toBe("complete");
    expect(localeGroupState([title, sub], "th")).toBe("untranslated");
    expect(localeGroupState([title, sub], "de")).toBe("untranslated");
    expect(localeGroupState([{}, {}], "de")).toBe("empty");
  });
});

describe("localeDisplayName", () => {
  it("names a locale in the admin language, code as fallback", () => {
    expect(localeDisplayName("de", "en")).toBe("German");
    expect(localeDisplayName("qq", "en")).toMatch(/^(QQ|qq)$/i);
  });
});
