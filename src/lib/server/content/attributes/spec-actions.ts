/**
 * The spec panel's three form actions for any entity type (#194):
 * set one value, remove one value, set or drop the entity's own family.
 * The host route does auth, the audit row and the response wording; this
 * does the form parsing and the service call, so a shop product and a
 * registry entry write values exactly the same way.
 */
import { AttributeError, type AttributeService } from "./service";
import { specInputFor } from "./panel";

export type SpecActionResult =
  { ok: true; audit: Record<string, unknown> } | { ok: false; error: string };

function message(err: unknown, fallback: string): string {
  if (err instanceof AttributeError) return err.message;
  return err instanceof Error ? err.message : fallback;
}

export async function setSpecValueFromForm(
  service: AttributeService,
  entityType: string,
  entityId: string,
  fd: FormData,
): Promise<SpecActionResult> {
  const attributeKey = String(fd.get("attributeKey") ?? "").trim();
  if (!attributeKey) return { ok: false, error: "Pick an attribute first" };
  const qualifier = String(fd.get("qualifier") ?? "").trim() || undefined;
  try {
    const attr = await service.getAttributeByKey(attributeKey);
    if (!attr) {
      return { ok: false, error: `Unknown attribute "${attributeKey}"` };
    }
    await service.setValue(
      entityType,
      entityId,
      attributeKey,
      specInputFor(attr.dataType, fd),
      qualifier,
    );
    return { ok: true, audit: { spec: attributeKey } };
  } catch (err) {
    return { ok: false, error: message(err, "Failed to save value") };
  }
}

export async function removeSpecValueFromForm(
  service: AttributeService,
  entityType: string,
  entityId: string,
  fd: FormData,
): Promise<SpecActionResult> {
  const attributeKey = String(fd.get("attributeKey") ?? "").trim();
  if (!attributeKey) return { ok: false, error: "Missing attribute" };
  const qualifier = String(fd.get("qualifier") ?? "").trim() || undefined;
  const locale = String(fd.get("locale") ?? "").trim() || undefined;
  try {
    await service.removeValue(
      entityType,
      entityId,
      attributeKey,
      qualifier,
      locale,
    );
    return { ok: true, audit: { specRemoved: attributeKey } };
  } catch (err) {
    return { ok: false, error: message(err, "Failed to remove value") };
  }
}

/** An empty key drops the override, so the entity inherits again. */
export async function setSpecFamilyFromForm(
  service: AttributeService,
  entityType: string,
  entityId: string,
  fd: FormData,
): Promise<SpecActionResult> {
  const familyKey = String(fd.get("familyKey") ?? "").trim();
  try {
    if (familyKey) await service.assignFamily(entityType, entityId, familyKey);
    else await service.unassignFamily(entityType, entityId);
    return { ok: true, audit: { specFamily: familyKey || null } };
  } catch (err) {
    return {
      ok: false,
      error: message(err, "Failed to change the spec family"),
    };
  }
}
