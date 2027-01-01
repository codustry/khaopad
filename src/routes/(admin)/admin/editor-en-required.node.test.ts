/**
 * Article and page saves still need an English title and body (the slug
 * comes from the English title). The error must follow the admin's
 * language, and a failed save must hand back what the user typed, so a
 * Thai-only draft is not lost.
 */
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { overwriteGetLocale } from "$lib/paraglide/runtime";
import { actions as articleNew } from "./articles/new/+page.server";
import { actions as articleEdit } from "./articles/[id]/+page.server";
import { actions as pageNew } from "./pages/new/+page.server";
import { actions as pageEdit } from "./pages/[id]/+page.server";

const read = (p: string) =>
  readFileSync(new URL(p, import.meta.url).pathname, "utf8");
const en = JSON.parse(read("../../../../messages/en.json")) as Record<
  string,
  string
>;
const th = JSON.parse(read("../../../../messages/th.json")) as Record<
  string,
  string
>;

const user = { id: "u1", role: "super_admin", email: "a@example.test" };
const existing = {
  id: "x1",
  slug: "hello",
  status: "draft",
  authorId: "u1",
  localizations: {},
};
const locals = {
  user,
  content: {
    getArticle: async () => existing,
    getPage: async () => existing,
  },
} as unknown as App.Locals;

/** A Thai-only draft: no English title or body. */
function thaiOnlyForm() {
  const f = new FormData();
  f.set("title_en", "");
  f.set("body_en", "");
  f.set("title_th", "สวัสดี");
  f.set("body_th", "เนื้อหาภาษาไทย");
  f.set("status", "draft");
  return f;
}

type Action = (event: unknown) => Promise<unknown>;
const CASES: [string, Action][] = [
  ["articles/new", articleNew.default as Action],
  ["articles/[id]", articleEdit.save as Action],
  ["pages/new", pageNew.default as Action],
  ["pages/[id]", pageEdit.save as Action],
];

async function run(action: Action) {
  const request = new Request("http://localhost/admin", {
    method: "POST",
    body: thaiOnlyForm(),
  });
  return (await action({
    request,
    locals,
    params: { id: "x1" },
    platform: undefined,
    url: new URL("http://localhost/admin"),
  })) as {
    status: number;
    data: { error: string; values: Record<string, unknown> };
  };
}

afterEach(() => overwriteGetLocale(() => "en"));

describe("English-required save error", () => {
  it("has a Thai message that differs from the English one", () => {
    expect(en.cms_err_en_required).toBe("English title and body are required.");
    expect(th.cms_err_en_required).toMatch(/[฀-๿]/);
    expect(th.cms_err_en_required).not.toBe(en.cms_err_en_required);
  });

  it.each(CASES)(
    "%s answers in English for an English admin",
    async (_, action) => {
      overwriteGetLocale(() => "en");
      const res = await run(action);
      expect(res.status).toBe(400);
      expect(res.data.error).toBe(en.cms_err_en_required);
    },
  );

  it.each(CASES)(
    "%s answers in Thai and keeps the Thai draft",
    async (_, action) => {
      overwriteGetLocale(() => "th");
      const res = await run(action);
      expect(res.status).toBe(400);
      expect(res.data.error).toBe(th.cms_err_en_required);
      expect(res.data.values.titleTh).toBe("สวัสดี");
      expect(res.data.values.bodyTh).toBe("เนื้อหาภาษาไทย");
    },
  );

  it.each([
    "./articles/new/+page.server.ts",
    "./articles/[id]/+page.server.ts",
    "./pages/new/+page.server.ts",
    "./pages/[id]/+page.server.ts",
  ])("%s has no English literal left", (file) => {
    expect(read(file)).not.toContain("English title and body are required.");
  });
});
