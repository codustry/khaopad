/**
 * Spec panel read model (#194) — what an editor needs to edit one
 * entity's attribute values.
 *
 * The panel is scoped to the entity's EFFECTIVE family (its own
 * override, else the declaration on its collection) and lists every
 * attribute that family declares, in the family's sort order, INCLUDING
 * the empty ones — an editor can only fill in `ultimate_pressure` if the
 * panel says it is expected. Values for attributes outside the family
 * are still listed, so nothing stored is ever hidden.
 *
 * Entity-type agnostic: `entity_type` is free text, so the same loader
 * serves registry entries (`entry`) and anything else with a stable id.
 */
import {
  AttributeError,
  type AttributeService,
  type EntityValueRow,
  type RawValueInput,
} from "./service";
import { FAMILIES } from "./units";

export interface SpecAttributeView {
  key: string;
  label: string;
  dataType: string;
  measureFamily: string | null;
  standardUnit: string | null;
  options: string[];
  qualifiers: string[];
  groupKey: string | null;
}

export interface SpecSlot extends SpecAttributeView {
  required: boolean;
  values: EntityValueRow[];
  /**
   * #386: the parent's values this entity falls back to — a shop
   * variant shows its product's value for every (qualifier, locale) it
   * leaves unset. Empty when there is no parent.
   */
  inherited: EntityValueRow[];
}

export interface SpecPanelData {
  families: { key: string; label: string }[];
  /** The collection's declaration, when it names a family that exists. */
  declaredFamilyKey: string | null;
  /** Effective family, after the override. */
  familyKey: string | null;
  familyLabel: string | null;
  source: "entity" | "declared" | null;
  overrideKey: string | null;
  /** Every declared attribute, in family order, empty ones included. */
  slots: SpecSlot[];
  /** Keys of required slots that have no value yet. */
  missingRequired: string[];
  /** Stored values for attributes the family does not declare (all values when there is no family). */
  otherValues: {
    key: string;
    label: string;
    values: EntityValueRow[];
    inherited: EntityValueRow[];
  }[];
  /** #386: the entity values fall back to, when it has one (a variant's product). */
  inheritsFrom: { entityType: string; entityId: string } | null;
  /** Every attribute, for the "show all attributes" picker. */
  attributes: SpecAttributeView[];
  /** Unit pick-lists per measure family (units.ts is server-only). */
  unitsByFamily: Record<string, string[]>;
}

function parseArray(json: string | null): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function familyLabel(
  labelsJson: string | null,
  key: string,
  locale: string,
): string {
  if (!labelsJson) return key;
  try {
    const labels = JSON.parse(labelsJson) as Record<string, string>;
    return labels[locale] || labels.en || key;
  } catch {
    return key;
  }
}

export async function loadSpecPanel(
  service: AttributeService,
  opts: {
    entityType: string;
    entityId: string;
    declaredFamilyKey?: string | null;
    locale: string;
    /** #386: fall back to this entity's values where ours are unset. */
    inheritFrom?: { entityType: string; entityId: string } | null;
  },
): Promise<SpecPanelData> {
  const parent = opts.inheritFrom ?? null;
  const [defs, familyRows, labels, values, resolved, parentValues] =
    await Promise.all([
      service.listAttributes(),
      service.listFamilies(),
      service.attributeLabels(opts.locale),
      service.listEntityValues(opts.entityType, opts.entityId),
      service.resolveEntityFamily(
        opts.entityType,
        opts.entityId,
        opts.declaredFamilyKey,
      ),
      parent
        ? service.listEntityValues(parent.entityType, parent.entityId)
        : Promise.resolve([] as EntityValueRow[]),
    ]);

  const view = (a: (typeof defs)[number]): SpecAttributeView => ({
    key: a.key,
    label: labels.get(a.key) ?? a.key,
    dataType: a.dataType,
    measureFamily: a.measureFamily,
    standardUnit: a.standardUnit,
    options: parseArray(a.optionsJson),
    qualifiers: parseArray(a.qualifiersJson),
    groupKey: a.groupKey,
  });

  const valuesByKey = new Map<string, EntityValueRow[]>();
  for (const v of values) {
    const list = valuesByKey.get(v.attributeKey) ?? [];
    list.push(v);
    valuesByKey.set(v.attributeKey, list);
  }
  // Parent values this entity does not override, slot by slot.
  const slotId = (v: EntityValueRow) =>
    `${v.attributeKey}|${v.qualifier ?? ""}|${v.locale ?? ""}`;
  const ownSlots = new Set(values.map(slotId));
  const inheritedByKey = new Map<string, EntityValueRow[]>();
  for (const v of parentValues) {
    if (ownSlots.has(slotId(v))) continue;
    const list = inheritedByKey.get(v.attributeKey) ?? [];
    list.push(v);
    inheritedByKey.set(v.attributeKey, list);
  }

  const slots: SpecSlot[] = resolved.familyKey
    ? (await service.familyAttributeList(resolved.familyKey)).map((r) => ({
        ...view(r.attribute),
        required: r.required,
        values: valuesByKey.get(r.attribute.key) ?? [],
        inherited: inheritedByKey.get(r.attribute.key) ?? [],
      }))
    : [];
  const inFamily = new Set(slots.map((s) => s.key));

  const otherValues = defs
    .filter(
      (a) =>
        !inFamily.has(a.key) &&
        (valuesByKey.has(a.key) || inheritedByKey.has(a.key)),
    )
    .map((a) => ({
      key: a.key,
      label: labels.get(a.key) ?? a.key,
      values: valuesByKey.get(a.key) ?? [],
      inherited: inheritedByKey.get(a.key) ?? [],
    }));

  const families = familyRows.map((f) => ({
    key: f.key,
    label: familyLabel(f.labelsJson, f.key, opts.locale),
  }));
  const declared =
    opts.declaredFamilyKey &&
    families.some((f) => f.key === opts.declaredFamilyKey)
      ? opts.declaredFamilyKey
      : null;

  return {
    families,
    declaredFamilyKey: declared,
    familyKey: resolved.familyKey,
    familyLabel:
      families.find((f) => f.key === resolved.familyKey)?.label ?? null,
    source: resolved.source,
    overrideKey: resolved.overrideKey,
    slots,
    missingRequired: slots
      .filter(
        (s) => s.required && s.values.length === 0 && s.inherited.length === 0,
      )
      .map((s) => s.key),
    otherValues,
    inheritsFrom: parent,
    attributes: defs.map(view),
    unitsByFamily: Object.fromEntries(
      Object.entries(FAMILIES).map(([family, def]) => [
        family,
        Object.keys(def.units),
      ]),
    ),
  };
}

/**
 * Map a posted spec form row onto the RawValueInput for the attribute's
 * data type. Only the TYPE shape is enforced here — the service does the
 * real validation (finite numbers, known units, declared options) and
 * its AttributeError messages surface verbatim.
 */
export function specInputFor(dataType: string, fd: FormData): RawValueInput {
  const num = (key: string): number | undefined => {
    const raw = String(fd.get(key) ?? "").trim();
    if (!raw) return undefined;
    return Number(raw);
  };

  switch (dataType) {
    case "number": {
      const value = num("value");
      if (value === undefined) {
        throw new AttributeError("A value is required", "INVALID_VALUE");
      }
      return { kind: "number", value, max: num("max") };
    }
    case "measurement": {
      const value = num("value");
      if (value === undefined) {
        throw new AttributeError("A value is required", "INVALID_VALUE");
      }
      return {
        kind: "measurement",
        value,
        unit: String(fd.get("unit") ?? "").trim(),
        max: num("max"),
      };
    }
    case "select":
      return { kind: "select", option: String(fd.get("option") ?? "") };
    case "multiselect":
      return {
        kind: "multiselect",
        options: fd
          .getAll("options")
          .map((o) => String(o))
          .filter(Boolean),
      };
    case "boolean":
      // Hidden "false" companion + checkbox "true": take the last value,
      // same convention as the entry form's checkboxes.
      return {
        kind: "boolean",
        value: String(fd.getAll("bool").at(-1) ?? "false") === "true",
      };
    case "text": {
      const locale = String(fd.get("locale") ?? "").trim() || undefined;
      return { kind: "text", value: String(fd.get("text") ?? ""), locale };
    }
    default:
      throw new AttributeError(
        `Unknown data type "${dataType}"`,
        "INVALID_DATA_TYPE",
      );
  }
}
