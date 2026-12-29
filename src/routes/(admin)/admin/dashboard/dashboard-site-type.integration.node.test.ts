/**
 * #366: "Change type" on Home saves in place (it used to link to a
 * Settings page that showed the same card again). Runs the real action
 * against the real migrations, and checks the Home card markup: compact
 * line, in-place picker, no link back to Settings.
 */
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { D1ContentProvider } from "$lib/server/content/providers/d1";
import { d1Shim, migratedDatabase } from "$lib/server/testing/sqlite-d1";
import { actions } from "./+page.server";

let sqlite: Database.Database;
let d1: D1Database;

beforeEach(() => {
  sqlite = migratedDatabase();
  d1 = d1Shim(sqlite);
  sqlite
    .prepare(
      `INSERT INTO users (id, name, email, email_verified, role, created_at, updated_at)
       VALUES ('u1', 'A', 'a@example.com', 1, 'admin', '2026-01-01', '2026-01-01')`,
    )
    .run();
  sqlite
    .prepare(
      "INSERT OR REPLACE INTO site_settings (key, value) VALUES ('enabledPlugins', ?)",
    )
    .run(JSON.stringify(["hello"]));
});

async function post(role: string, siteType: string) {
  const fd = new FormData();
  fd.set("site_type", siteType);
  const event = {
    request: new Request("http://localhost/admin/dashboard?/siteType", {
      method: "POST",
      body: fd,
    }),
    locals: {
      user: { id: "u1", role, email: "a@example.com", name: "A" },
      content: new D1ContentProvider(d1),
    },
    platform: { env: { DB: d1 } },
  };
  return actions.siteType(event as never);
}

const enabled = () =>
  JSON.parse(
    (
      sqlite
        .prepare("SELECT value FROM site_settings WHERE key = 'enabledPlugins'")
        .get() as { value: string }
    ).value,
  );

describe("Home site type (#366)", () => {
  it("switches to an online store and back, keeping other plugins", async () => {
    expect(await post("admin", "store")).toEqual({ siteTypeSaved: "store" });
    expect(enabled()).toEqual(["hello", "shop"]);
    expect(await post("super_admin", "website")).toEqual({
      siteTypeSaved: "website",
    });
    expect(enabled()).toEqual(["hello"]);
    const audits = sqlite
      .prepare("SELECT action FROM audit_log WHERE action = 'settings.update'")
      .all();
    expect(audits).toHaveLength(2);
  });

  it("refuses editors and forged values, writing nothing", async () => {
    expect(await post("editor", "store")).toMatchObject({ status: 403 });
    expect(await post("admin", "marketplace")).toMatchObject({ status: 400 });
    expect(enabled()).toEqual(["hello"]);
  });

  it("Home renders the compact card with the in-place picker, not a Settings link", () => {
    const page = readFileSync(
      new URL("./+page.svelte", import.meta.url),
      "utf8",
    );
    const snippet = page.slice(
      page.indexOf("{#snippet siteType"),
      page.indexOf("{/snippet}", page.indexOf("{#snippet siteType")),
    );
    expect(snippet).toContain(
      "action={canChangeSiteType ? '?/siteType' : null}",
    );
    expect(snippet).toContain("compact");
    expect(snippet).not.toContain("#features");
  });
});
