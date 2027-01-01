/**
 * The field that names an entry in admin lists and search.
 *
 * One rule, shared by the entry list, the ⌘K search and the inverted
 * index writer, so "what the list shows" and "what search can find"
 * never drift apart:
 *
 *   1. a text field called `title`, then one called `name`
 *   2. otherwise the first text field in declared order
 *   3. otherwise none — the list falls back to the slug
 *
 * Fields must arrive in declared order (getCollection sorts by position).
 */
import type { CollectionField } from "./schema";

type FieldLike = Pick<CollectionField, "apiId" | "type">;

export function displayFieldOf<F extends FieldLike>(fields: F[]): F | null {
  const text = fields.filter((f) => f.type === "text");
  return (
    text.find((f) => f.apiId === "title") ??
    text.find((f) => f.apiId === "name") ??
    text[0] ??
    null
  );
}
