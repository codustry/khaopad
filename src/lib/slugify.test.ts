import { describe, it, expect } from "vitest";
import { SLUG_MAX_LENGTH, SLUG_RE, slugify, slugifyPath } from "./utils";

describe("slugify", () => {
  it("keeps the documented basics", () => {
    expect(slugify("Hello World")).toBe("hello-world");
    expect(slugify("My First Post!")).toBe("my-first-post");
    expect(slugify("สวัสดี Hello")).toBe("hello");
    expect(slugify("สวัสดี")).toBe("");
    expect(slugify("Café crème")).toBe("cafe-creme");
    expect(slugify("Don't stop")).toBe("dont-stop");
    expect(slugify("  --a  b--  ")).toBe("a-b");
  });

  it("transliterates letters NFKD can't decompose", () => {
    expect(slugify("Œuvre Straße Øresund")).toBe("oeuvre-strasse-oresund");
    expect(slugify("Æsir")).toBe("aesir");
    expect(slugify("Łódź")).toBe("lodz");
    expect(slugify("Þór")).toBe("thor");
  });

  it("treats _ and . as word separators", () => {
    expect(slugify("foo_bar")).toBe("foo-bar");
    expect(slugify("Node.js 2.0")).toBe("node-js-2-0");
    expect(slugify("a__b..c")).toBe("a-b-c");
  });

  it("returns an already-valid slug unchanged (existing slugs stay stable)", () => {
    for (const s of [
      "strae",
      "nodejs-20",
      "foobar",
      "uvre-strae-resund",
      "x".repeat(150),
    ]) {
      expect(slugify(s)).toBe(s);
    }
  });

  it("caps derived slugs at a word boundary", () => {
    const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
    const out = slugify(long);
    expect(out.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    expect(out).toMatch(SLUG_RE);
    expect(long.toLowerCase().replace(/ /g, "-").startsWith(out)).toBe(true);
    expect(slugify("A".repeat(200))).toHaveLength(SLUG_MAX_LENGTH);
  });

  it("always produces a valid slug or empty string", () => {
    for (const s of ["!!", "a-", "-a-", "Ünïcödé", "100%", "C++ & C#", "x/y"]) {
      const out = slugify(s);
      expect(out === "" || SLUG_RE.test(out)).toBe(true);
    }
  });
});

describe("slugifyPath (nested page slugs)", () => {
  it("keeps nesting and normalises each segment", () => {
    expect(slugifyPath("docs/getting-started")).toBe("docs/getting-started");
    expect(slugifyPath("About/Our Team")).toBe("about/our-team");
    expect(slugifyPath(" /Docs/Getting Started/ ")).toBe(
      "docs/getting-started",
    );
  });

  it("drops empty segments", () => {
    expect(slugifyPath("a//b")).toBe("a/b");
    expect(slugifyPath("/")).toBe("");
    expect(slugifyPath("สวัสดี/hello")).toBe("hello");
  });

  it("matches slugify for a flat slug", () => {
    for (const s of ["about", "Hello World", "Café crème", "x".repeat(150)]) {
      expect(slugifyPath(s)).toBe(slugify(s));
    }
  });

  it("is stable: an already-normalised path is returned unchanged", () => {
    for (const s of ["a/b", "docs/getting-started", "a1/b-2/c3"]) {
      expect(slugifyPath(slugifyPath(s))).toBe(s);
    }
  });
});
