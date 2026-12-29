/**
 * How a page's primary action looks on a phone (#367, Shopify mobile's
 * header): one round icon button instead of a labelled button, so the
 * title, the "⋯" menu and the action share one row at 375px.
 *
 * - `own`: the action brings an icon (`phoneIcon`, else `icon`).
 * - `create`: a link to a create screen (`…/new`), drawn as "+".
 * - `null`: a text-only action (Save, Restore) keeps its label, because
 *   no icon says "Save this form" as clearly as the word.
 *
 * Pure and Svelte-free so it is unit tested (page-actions.test.ts).
 */
export type PhonePrimaryKind = "own" | "create" | null;

export function isCreateHref(href: string | undefined | null): boolean {
  if (!href) return false;
  const path = href.split(/[?#]/)[0];
  return /\/new\/?$/.test(path);
}

export function phonePrimaryKind(
  action:
    | { icon?: unknown; phoneIcon?: unknown; href?: string | null }
    | undefined
    | null,
): PhonePrimaryKind {
  if (!action) return null;
  if (action.phoneIcon || action.icon) return "own";
  if (isCreateHref(action.href)) return "create";
  return null;
}
