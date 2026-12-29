import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Guards the phone shell polish of #367: the search button, its
 * collision rules, the open drawer and the compact page header. These
 * are markup and CSS hooks that a refactor can drop without breaking a
 * build; the e2e run (375px) checked the result on screen.
 */
const DIR = new URL(".", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(DIR, rel), "utf8");
const layout = read("../../../routes/(admin)/admin/+layout.svelte");
const css = read("../../../app.css");

describe("phone search button", () => {
  const fab = layout.slice(layout.indexOf("data-admin-search-fab") - 200);

  it("opens the command palette, is named, and is phone-only", () => {
    expect(fab).toMatch(/onclick=\{openCommandPalette\}/);
    expect(fab).toMatch(/aria-label=\{m\.admin_search_trigger\(\)\}/);
    expect(fab).toMatch(/aria-haspopup="dialog"/);
    expect(fab).toMatch(/lg:hidden/);
    // 48px: above the 44px touch minimum.
    expect(fab).toMatch(/h-12 w-12/);
  });

  it("sits above the tab bar and clear of the safe areas", () => {
    expect(css).toMatch(
      /\[data-admin-search-fab\]\s*\{[^}]*left:\s*calc\(1rem \+ env\(safe-area-inset-left\)\)/,
    );
    expect(css).toMatch(
      /\[data-admin-search-fab\]\s*\{[^}]*bottom:\s*calc\(var\(--admin-tabbar-h\)/,
    );
  });

  it("lifts over a sticky primary bar and hides while a SaveBar shows", () => {
    expect(css).toMatch(
      /:has\(\[data-admin-sticky-primary\]\)\s+\[data-admin-search-fab\]/,
    );
    expect(css).toMatch(
      /:has\(\[data-admin-savebar\]\) \[data-admin-search-fab\]\s*\{\s*display:\s*none/,
    );
    expect(read("SaveBar.svelte")).toMatch(/data-admin-savebar/);
    expect(read("Page.svelte")).toMatch(/data-admin-sticky-primary/);
  });
});

describe("phone drawer", () => {
  const src = read("Sidebar.svelte");
  it("uses the drawer tree and opens every folder there", () => {
    expect(src).toMatch(
      /variant === 'drawer' \? buildDrawerTree : buildSidebarTree/,
    );
    expect(src).toMatch(/drawerOpen\[node\.id\] \?\? true/);
  });
});

describe("page header on phones", () => {
  const src = read("Page.svelte");
  it("drops the record arrows below sm", () => {
    expect(src).toMatch(
      /aria-label=\{m\.admin_record_pagination\(\)\} class="hidden items-center gap-1 sm:flex"/,
    );
  });
  it("renders the compact primary as a named round icon button", () => {
    const snip = src.slice(src.indexOf("{#snippet compactPrimary"));
    expect(snip).toMatch(/size="icon"/);
    expect(snip).toMatch(/rounded-full/);
    expect(snip).toMatch(/aria-label=\{name\}/);
  });
});
