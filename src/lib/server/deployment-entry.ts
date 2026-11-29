/**
 * Server-only entry that loads deployment-owned server registrations.
 *
 * `src/lib/deployment/` is deployment territory (docs/THEME-CONTRACT.md §8).
 * A deployment drops `home-loader.server.ts` there and calls `setHomeLoader`;
 * this glob evaluates it, so no engine file has to be edited. The glob
 * matches nothing on a stock install, which is a no-op.
 */
import.meta.glob("/src/lib/deployment/home-loader.server.ts", { eager: true });
