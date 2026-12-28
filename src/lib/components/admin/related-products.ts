/**
 * Pure helpers for the article editor's Related products card, kept out
 * of the component so they can be unit-tested without a DOM.
 */
export type RefKind = "featured" | "mentioned" | "promoted";
export type ProductRef = { productId: string; refKind: RefKind };

export const REF_KINDS: readonly RefKind[] = [
  "featured",
  "mentioned",
  "promoted",
];

/**
 * Apply a picker selection to the linked list: products still picked keep
 * their kind and position, newly picked ones are appended as `featured`,
 * and products no longer picked are dropped.
 */
export function applyPickedProducts(
  linked: readonly ProductRef[],
  pickedIds: readonly string[],
  defaultKind: RefKind = "featured",
): ProductRef[] {
  const picked = new Set(pickedIds);
  const kept = linked.filter((r) => picked.has(r.productId));
  const have = new Set(kept.map((r) => r.productId));
  const added = pickedIds
    .filter((id) => !have.has(id))
    .map((productId) => ({ productId, refKind: defaultKind }));
  return [...kept, ...added];
}

/** Change one product's kind; unknown products are left alone. */
export function setRefKind(
  linked: readonly ProductRef[],
  productId: string,
  refKind: RefKind,
): ProductRef[] {
  return linked.map((r) => (r.productId === productId ? { ...r, refKind } : r));
}

/** Form values, one `refs` input each: `productId:refKind`. */
export function refsFormValues(linked: readonly ProductRef[]): string[] {
  return linked.map((r) => `${r.productId}:${r.refKind}`);
}

/** A stable string for dirty tracking: order-insensitive. */
export function refsSnapshot(linked: readonly ProductRef[]): string {
  return refsFormValues(linked).sort().join("|");
}

/**
 * Parse posted `refs` values. Invalid kinds and empty ids are skipped;
 * a product posted twice keeps its last kind.
 */
export function parseRefs(raw: readonly string[]): ProductRef[] {
  const byId = new Map<string, RefKind>();
  for (const entry of raw) {
    const [productId, refKind] = entry.split(":");
    if (!productId || !(REF_KINDS as readonly string[]).includes(refKind ?? ""))
      continue;
    byId.set(productId, refKind as RefKind);
  }
  return [...byId].map(([productId, refKind]) => ({ productId, refKind }));
}
