/**
 * scripts/khaopad-d1-migrate.sh against a fake wrangler. Pins the retry
 * rule used by deploy.yml and khaopad-update.yml:
 *  - "D1 DB is overloaded [code: 7429]" is retried, up to 4 tries;
 *  - any other error fails at once, with wrangler's exit code;
 *  - the result goes to $GITHUB_STEP_SUMMARY.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(
  new URL("../../../../scripts/khaopad-d1-migrate.sh", import.meta.url),
);

const OVERLOADED =
  "✘ [ERROR] A request to the Cloudflare API failed. D1 DB is overloaded. Too many requests queued. [code: 7429]";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "d1-migrate-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/**
 * A fake wrangler that plays `outcomes` in order, one per call:
 * "ok", "overloaded" or "broken". Records each call's arguments.
 */
function fakeWrangler(outcomes: string[]): string {
  const bin = join(dir, "wrangler");
  writeFileSync(join(dir, "outcomes"), outcomes.join("\n") + "\n");
  writeFileSync(
    bin,
    `#!/usr/bin/env bash
n=$(cat "${dir}/count" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "${dir}/count"
echo "$*" >> "${dir}/calls"
case "$(sed -n "\${n}p" "${dir}/outcomes")" in
  ok) echo "Migrations applied"; exit 0 ;;
  overloaded) echo "${OVERLOADED}" >&2; exit 1 ;;
  *) echo "✘ [ERROR] near \\"ALTER\\": syntax error [code: 7500]" >&2; exit 2 ;;
esac
`,
  );
  chmodSync(bin, 0o755);
  return bin;
}

function run(outcomes: string[]) {
  const summary = join(dir, "summary.md");
  const res = spawnSync("bash", [SCRIPT, "site-db", "production"], {
    encoding: "utf8",
    env: {
      ...process.env,
      D1_MIGRATE_WRANGLER: fakeWrangler(outcomes),
      D1_MIGRATE_DELAYS: "0 0 0",
      GITHUB_STEP_SUMMARY: summary,
    },
  });
  const calls = existsSync(join(dir, "calls"))
    ? readFileSync(join(dir, "calls"), "utf8").trim().split("\n")
    : [];
  return {
    status: res.status,
    out: res.stdout + res.stderr,
    calls,
    summary: existsSync(summary) ? readFileSync(summary, "utf8") : "",
  };
}

describe("khaopad-d1-migrate.sh", () => {
  it("applies on the first try and writes the summary", () => {
    const r = run(["ok"]);
    expect(r.status).toBe(0);
    expect(r.calls).toEqual([
      "d1 migrations apply site-db --remote --env production",
    ]);
    expect(r.summary).toContain("### D1 migrations (production)");
    expect(r.summary).toContain("Applied on try 1 of 4.");
    expect(r.summary).toContain("Migrations applied");
  });

  it("retries a D1 overload (7429) and succeeds", () => {
    const r = run(["overloaded", "overloaded", "ok"]);
    expect(r.status).toBe(0);
    expect(r.calls).toHaveLength(3);
    expect(r.out).toContain("D1 is overloaded (7429). Trying again");
    expect(r.summary).toContain("Applied on try 3 of 4.");
  });

  it("gives up after 4 overloaded tries", () => {
    const r = run(["overloaded", "overloaded", "overloaded", "overloaded"]);
    expect(r.status).toBe(1);
    expect(r.calls).toHaveLength(4);
    expect(r.out).toContain("stayed overloaded (7429) for 4 tries");
    expect(r.summary).toContain("Failed: D1 stayed overloaded");
  });

  it("does not retry any other error", () => {
    const r = run(["broken", "ok"]);
    expect(r.status).toBe(2);
    expect(r.calls).toHaveLength(1);
    expect(r.out).toContain("Not retried");
    expect(r.summary).toContain("Failed on try 1 of 4 (exit 2). Not retried.");
  });

  it("stops retrying when an overload turns into a real error", () => {
    const r = run(["overloaded", "broken", "ok"]);
    expect(r.status).toBe(2);
    expect(r.calls).toHaveLength(2);
  });

  it("refuses unsafe arguments", () => {
    const res = spawnSync("bash", [SCRIPT, "db; rm -rf /", "production"], {
      encoding: "utf8",
    });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("Usage");
  });
});
