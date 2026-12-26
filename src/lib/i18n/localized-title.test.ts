import { describe, expect, it } from "vitest";
import { localizedTitle } from "./localized-title";

describe("localizedTitle", () => {
  const l = { en: { title: "Indigo scarves" }, th: { title: "ผ้าพันคอคราม" } };

  it("prefers the admin locale", () => {
    expect(localizedTitle(l, "th", "slug")).toBe("ผ้าพันคอคราม");
    expect(localizedTitle(l, "en", "slug")).toBe("Indigo scarves");
  });

  it("falls back to the other locale, then the fallback", () => {
    expect(localizedTitle({ en: { title: "Only EN" } }, "th", "s")).toBe(
      "Only EN",
    );
    expect(localizedTitle({ th: { title: " " } }, "en", "s")).toBe("s");
  });
});
