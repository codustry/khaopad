#!/usr/bin/env node
// Fails fast when better-sqlite3 cannot load on this machine.
//
// better-sqlite3 is a devDependency: only the integration tests
// (*.integration.node.test.ts) and local tooling use it. Since 13.x it
// ships prebuilt binaries for linux-x64/arm64 (glibc and musl),
// darwin-x64/arm64 and win32-x64/arm64, so package.json lists it under
// pnpm.neverBuiltDependencies: pnpm would otherwise run an implicit
// `node-gyp rebuild` for its binding.gyp, which fails on machines without
// node-gyp on PATH (a self-hosted macOS runner with pnpm/action-setup).
//
// Without this check a load failure does not fail cleanly: it kills the
// vitest worker ("Worker exited unexpectedly") and the integration tests
// are silently counted as not run.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
try {
  const Database = require("better-sqlite3");
  const db = new Database(":memory:");
  const { v } = db.prepare("select sqlite_version() as v").get();
  db.close();
  console.log(
    `better-sqlite3 loads (SQLite ${v}, ${process.platform}-${process.arch}).`,
  );
} catch (err) {
  console.error(
    `::error::better-sqlite3 does not load on ${process.platform}-${process.arch}: ${err?.message ?? err}`,
  );
  console.error(
    "No prebuilt binary fits this platform or Node version. Build it once with a C++ toolchain: (cd node_modules/better-sqlite3 && npx --yes node-gyp rebuild --release)",
  );
  process.exit(1);
}
