/**
 * LoadState (5.2, Tonbab's `LoadState`): which of loading, error, empty
 * or the data an admin list shows.
 *
 * One decision, used by `LoadState.svelte` (and through it IndexTable),
 * so every list screen answers it the same way:
 *
 * - **error** wins: a list whose load failed must never read as "you
 *   have nothing yet" (EmptyState's own rule: empty is not error).
 * - **loading** only while there is nothing to show yet. With rows
 *   already on screen a reload keeps them (IndexTable dims them), so the
 *   layout does not jump to a skeleton and back.
 * - **filtered** when a search or filter matched nothing: "no matches,
 *   clear filters", never "no records yet", which reads like data loss.
 * - **empty** when there really are no records.
 */
export type LoadStatus = "error" | "loading" | "filtered" | "empty" | "ready";

export function loadStatus(opts: {
  count: number;
  loading?: boolean;
  error?: unknown;
  filtered?: boolean;
}): LoadStatus {
  if (opts.error) return "error";
  if (opts.count > 0) return "ready";
  if (opts.loading) return "loading";
  return opts.filtered ? "filtered" : "empty";
}

/** The message to show for an error value, or null for the default. */
export function errorMessage(error: unknown): string | null {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message;
  return null;
}
