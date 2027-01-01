/**
 * What the purchase-order form needs (#368, part 4): suppliers,
 * locations and the variant picker. Shared by /new and /[id].
 */
import { listLocations } from "$plugins/shop/locations";
import { listSuppliers } from "$plugins/shop/purchase-orders";
import { loadPurchasableVariants } from "$lib/server/shop/purchasing-admin";

export async function purchaseOrderFormData(d1: D1Database, locale: string) {
  const [suppliers, locations, variants] = await Promise.all([
    listSuppliers(d1),
    listLocations(d1),
    loadPurchasableVariants(d1, locale),
  ]);
  return {
    suppliers: suppliers
      .filter((s) => s.active)
      .map((s) => ({ id: s.id, name: s.name, paymentTerms: s.paymentTerms })),
    locations: locations
      .filter((l) => l.active)
      .map((l) => ({ id: l.id, name: l.name, isDefault: l.isDefault })),
    variants,
  };
}

/** The form posts its lines as JSON in one field. */
export function readPoForm(fd: FormData): Record<string, unknown> {
  let lines: unknown;
  try {
    lines = JSON.parse(String(fd.get("lines") ?? "[]"));
  } catch {
    lines = null;
  }
  return {
    supplierId: fd.get("supplierId"),
    locationId: fd.get("locationId"),
    expectedAt: fd.get("expectedAt"),
    reference: fd.get("reference"),
    notes: fd.get("notes"),
    lines,
  };
}
