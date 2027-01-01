/**
 * The RSS auto-discovery <link> is emitted only when /feed.xml has items.
 *
 * It used to be unconditional, so a site with no published articles
 * advertised an empty feed on every page. Source assertions, like
 * layout-seam.node.test.ts: the vitest config has no DOM to render in.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("RSS auto-discovery link", () => {
  const seo = read("src/lib/components/seo/Seo.svelte");
  const layout = read("src/routes/(www)/+layout.svelte");
  const server = read("src/routes/(www)/+layout.server.ts");

  it("is inside {#if hasFeed} in Seo.svelte, off by default", () => {
    expect(seo).toMatch(
      /\{#if hasFeed\}\s*<link rel="alternate" type="application\/rss\+xml"/,
    );
    expect(seo).toMatch(/hasFeed = false/);
    // Exactly one RSS link, and it is the guarded one.
    expect(seo.match(/application\/rss\+xml/g)).toHaveLength(1);
  });

  it("gets hasFeed from the public layout data", () => {
    expect(layout).toMatch(/hasFeed=\{data\.hasFeed\}/);
    expect(server).toMatch(/const hasFeed = nav\.articleSlugById\.size > 0;/);
    expect(server).toMatch(/^\s+hasFeed,$/m);
  });
});
