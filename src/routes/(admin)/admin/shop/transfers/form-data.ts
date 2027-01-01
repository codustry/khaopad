/**
 * What the transfer form needs (#368, part 5): active locations, the
 * variant picker, and what is available where. Shared by /new and /[id].
 */
import { listLocations } from "$plugins/shop/locations";
import { loadPurchasableVariants } from "$lib/server/shop/purchasing-admin";
import { availableByLevel } from "$lib/server/shop/stock-ops-guard";

export async function transferFormData(d1: D1Database, locale: string) {
  const [locations, variants, available] = await Promise.all([
    listLocations(d1),
    loadPurchasableVariants(d1, locale),
    availableByLevel(d1),
  ]);
  return {
    locations: locations
      .filter((l) => l.active)
      .map((l) => ({ id: l.id, name: l.name, isDefault: l.isDefault })),
    variants: variants.map((v) => ({
      id: v.id,
      title: v.title,
      sku: v.sku,
      vendor: v.vendor,
      imageMediaId: v.imageMediaId,
    })),
    available,
  };
}

/** The form posts its lines as JSON in one field. */
export function readTransferForm(fd: FormData): Record<string, unknown> {
  let lines: unknown;
  try {
    lines = JSON.parse(String(fd.get("lines") ?? "[]"));
  } catch {
    lines = null;
  }
  return {
    fromLocationId: fd.get("fromLocationId"),
    toLocationId: fd.get("toLocationId"),
    reference: fd.get("reference"),
    notes: fd.get("notes"),
    lines,
  };
}
