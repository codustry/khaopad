/**
 * Saving a page with a nested slug ("docs/getting-started") through the
 * real admin save action, D1ContentProvider and redirects table, on
 * SQLite with every migration.
 *
 * Before the fix, plain slugify() stripped the "/", so an untouched save
 * looked like a rename: the slug became "docsgetting-started" and a 301
 * from the old URL was written.
 */
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { D1ContentProvider } from "$lib/server/content/providers/d1";
import { actions } from "./+page.server";

let sqlite: Database.Database;
let d1: D1Database;
let provider: D1ContentProvider;

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  provider = new D1ContentProvider(d1);
  sqlite
    .prepare(
      `INSERT INTO users (id, email, name, role, created_at, updated_at)
       VALUES ('u1', 'a@example.com', 'A', 'super_admin', 'n', 'n')`,
    )
    .run();
});

const redirectRows = () =>
  sqlite
    .prepare(`SELECT from_path, to_path FROM redirects ORDER BY from_path`)
    .all();

async function save(id: string, slug: string) {
  const form = new FormData();
  form.set("title_en", "Getting started");
  form.set("body_en", "Hello");
  form.set("slug", slug);
  form.set("template", "default");
  form.set("status", "published");
  const event = {
    request: new Request("http://localhost/admin/pages/x?/save", {
      method: "POST",
      body: form,
    }),
    params: { id },
    locals: {
      user: { id: "u1", role: "super_admin" },
      content: provider,
    },
    platform: { env: { DB: d1 } },
  };
  return (actions.save as (e: unknown) => Promise<unknown>)(event);
}

async function nestedPage() {
  return provider.createPage({
    authorId: "u1",
    slug: "docs/getting-started",
    status: "published",
    localizations: { en: { title: "Getting started", body: "Hello" } },
  });
}

describe("page save with a nested slug", () => {
  it("createPage keeps the nesting", async () => {
    const page = await nestedPage();
    expect(page.slug).toBe("docs/getting-started");
  });

  it("an untouched save keeps the slug and writes no redirect", async () => {
    const page = await nestedPage();
    const res = await save(page.id, "docs/getting-started");
    expect(res).toEqual({ ok: true });
    expect((await provider.getPage(page.id))!.slug).toBe(
      "docs/getting-started",
    );
    expect(redirectRows()).toEqual([]);
  });

  it("messy input that normalises to the same slug is not a rename", async () => {
    const page = await nestedPage();
    await save(page.id, " /Docs/Getting Started/ ");
    expect((await provider.getPage(page.id))!.slug).toBe(
      "docs/getting-started",
    );
    expect(redirectRows()).toEqual([]);
  });

  it("a real rename normalises each segment and leaves a 301", async () => {
    const page = await nestedPage();
    await save(page.id, "Docs//Start Here");
    expect((await provider.getPage(page.id))!.slug).toBe("docs/start-here");
    expect(redirectRows()).toEqual([
      { from_path: "/docs/getting-started", to_path: "/docs/start-here" },
    ]);
  });

  it("flat slugs behave as before", async () => {
    const page = await provider.createPage({
      authorId: "u1",
      slug: "about",
      status: "published",
      localizations: { en: { title: "About", body: "x" } },
    });
    await save(page.id, "about");
    expect(redirectRows()).toEqual([]);
    await save(page.id, "About Us");
    expect((await provider.getPage(page.id))!.slug).toBe("about-us");
    expect(redirectRows()).toEqual([
      { from_path: "/about", to_path: "/about-us" },
    ]);
  });
});
