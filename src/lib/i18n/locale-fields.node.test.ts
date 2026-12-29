import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * #202 — settings-style per-locale fields must follow `supportedLocales`,
 * not name `en`/`th`. A pair of `_en` / `_th` form keys in one of these
 * handlers is the smell this guards against coming back.
 */
const root = resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const SCREENS: Array<{ files: string[]; prefix: string }> = [
  {
    prefix: "hero_(title|subtitle)",
    files: [
      "src/routes/(admin)/admin/settings/+page.server.ts",
      "src/routes/(admin)/admin/settings/+page.svelte",
    ],
  },
  {
    prefix: "label",
    files: [
      "src/routes/(admin)/admin/navigation/+page.server.ts",
      "src/routes/(admin)/admin/navigation/+page.svelte",
    ],
  },
  {
    prefix: "success",
    files: [
      "src/routes/(admin)/admin/forms/new/+page.server.ts",
      "src/routes/(admin)/admin/forms/[id]/+page.server.ts",
      "src/routes/(admin)/admin/forms/FormEditor.svelte",
    ],
  },
];

describe("per-locale settings fields (#202)", () => {
  for (const { files, prefix } of SCREENS) {
    for (const file of files) {
      it(`${file} has no hard-coded ${prefix}_en / _th field`, () => {
        const re = new RegExp(`["'\`]${prefix}_(en|th)["'\`]`);
        expect(read(file)).not.toMatch(re);
      });
    }
  }

  it("the settings, navigation and forms screens render LocaleFields", () => {
    for (const f of [
      "src/routes/(admin)/admin/settings/+page.svelte",
      "src/routes/(admin)/admin/navigation/+page.svelte",
      "src/routes/(admin)/admin/forms/FormEditor.svelte",
    ]) {
      expect(read(f)).toContain("<LocaleFields");
    }
  });

  it("the default-locale picker lists the supported locales", () => {
    const src = read("src/routes/(admin)/admin/settings/+page.svelte");
    expect(src).not.toContain('<option value="th">');
    expect(src).toContain("defaultLocaleOptions");
  });
});
