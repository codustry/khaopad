/**
 * Attribute service — Phase 3 (#88).
 *
 * Write side: define attributes, assemble families, set values with
 * unit normalization and type validation.
 *
 * Read side: the three capabilities #88 says rich text cannot provide —
 *
 *   datasheet(entity)          one entity's specs, grouped, display-ready
 *   compare(entities)          rows × attributes, pivoted for a table
 *   facet(attribute, range)    entity ids matching a typed predicate
 *
 * All three are batched: one query per entity *set*, never per entity,
 * so they don't reintroduce the N+1 that Phase 1 removed.
 */
import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { nanoid } from "nanoid";
import {
  attributeDefinitionLocalizations,
  attributeDefinitions,
  attributeFamilies,
  attributeValues,
  entityFamilies,
  familyAttributes,
  ATTRIBUTE_DATA_TYPES,
  NON_LOCALIZED_SENTINEL,
  UNQUALIFIED_SENTINEL,
  type AttributeDataType,
  type AttributeDefinition,
} from "./schema";
import {
  FAMILIES,
  isMeasureFamily,
  normalize,
  UnitError,
  type MeasureFamily,
} from "./units";

/** Statements per D1 batch for bulk writes. */
const BATCH_SIZE = 50;

/** D1 binds at most 100 parameters per statement. */
const D1_MAX_BIND_PARAMS = 100;

/** Machine keys double as JSON keys and API params. */
const KEY_PATTERN = /^[a-z](?:_?[a-z0-9])*$/;
const KEY_MAX_LENGTH = 63;

export class AttributeError extends Error {
  constructor(
    message: string,
    readonly code:
      | "INVALID_KEY"
      | "DUPLICATE_KEY"
      | "UNKNOWN_ATTRIBUTE"
      | "UNKNOWN_FAMILY"
      | "INVALID_DATA_TYPE"
      | "INVALID_CONFIG"
      | "INVALID_VALUE"
      | "MISSING_UNIT"
      | "UNKNOWN_UNIT"
      | "REQUIRED_MISSING"
      | "INVALID_VARIANT_AXIS"
      | "IN_USE"
      | "HAS_VALUES",
    /** Stored-value counts behind a HAS_VALUES refusal (#194). */
    readonly usage?: { values: number; entities: number },
  ) {
    super(message);
    this.name = "AttributeError";
  }
}

function assertValidKey(key: string, what: string): void {
  if (!KEY_PATTERN.test(key) || key.length > KEY_MAX_LENGTH) {
    throw new AttributeError(
      `Invalid ${what} "${key}" — lowercase letters, digits and single underscores only, max ${KEY_MAX_LENGTH} chars`,
      "INVALID_KEY",
    );
  }
}

/** A resolved value, ready to render. */
export interface ResolvedValue {
  attributeKey: string;
  attributeId: string;
  dataType: AttributeDataType;
  label: string;
  groupKey: string | null;
  position: number;
  /**
   * Standard-unit LOWER bound, for sorting/comparing. Null for
   * non-numeric. Equals `standardValueMax` for a scalar.
   */
  standardValue: number | null;
  /** Standard-unit UPPER bound (#98). Equals `standardValue` for a scalar. */
  standardValueMax: number | null;
  /**
   * Context discriminator (#98) — '50hz', '230v' — or null when the value
   * is unqualified. The compare view aligns rows by (attribute, qualifier).
   */
  qualifier: string | null;
  /** Value in the unit it was authored in — what a datasheet shows. */
  displayValue: string | number | boolean | string[] | null;
  /** Authored unit, e.g. 'mbar'. Null for non-measurements. */
  unit: string | null;
  measureFamily: string | null;
  /** Locale of a per-language `text` value; null when not per-locale. */
  locale: string | null;
  /**
   * Shop variants only (#386): true when the variant has no value of its
   * own for this (attribute, qualifier, locale) and the row is the
   * product's value. Absent for every other entity type.
   */
  inherited?: boolean;
}

/**
 * One stored value as the entry editor needs it: sentinel locale /
 * qualifier mapped back to null, display value and range max in the
 * authored unit. Unlike ResolvedValue this carries the row's exact
 * identity, so a remove can target one (attribute, locale, qualifier).
 */
export interface EntityValueRow {
  attributeKey: string;
  attributeId: string;
  dataType: AttributeDataType;
  /** Null when the value is not per-locale. */
  locale: string | null;
  /** Null when the value is unqualified. */
  qualifier: string | null;
  displayValue: string | number | boolean | string[] | null;
  /** Range upper bound in the authored unit; null for scalars. */
  displayValueMax: number | null;
  unit: string | null;
  standardValue: number | null;
  standardValueMax: number | null;
  groupKey: string | null;
  position: number;
}

export interface DatasheetGroup {
  groupKey: string | null;
  rows: ResolvedValue[];
}

export interface CreateAttributeInput {
  key: string;
  dataType: AttributeDataType;
  /** Required when dataType is 'measurement'. */
  measureFamily?: string;
  /** Required for select / multiselect. */
  options?: string[];
  groupKey?: string;
  position?: number;
  labels?: Record<string, { label: string; description?: string }>;
  createdBy?: string;
}

/**
 * A value as supplied by a caller, before normalization.
 *
 * `max` (#98) makes a numeric value an INTERVAL rather than a point.
 * Omit it for a scalar — both bounds are then set equal, so every query
 * is an overlap test regardless of which shape was authored.
 */
export type RawValueInput =
  | { kind: "number"; value: number; max?: number }
  | { kind: "measurement"; value: number; unit: string; max?: number }
  | { kind: "select"; option: string }
  | { kind: "multiselect"; options: string[] }
  | { kind: "boolean"; value: boolean }
  | { kind: "text"; value: string; locale?: string };

/**
 * Entity types the public specs API may expose, and the SQL that says
 * which entities of that type a visitor can see. Kept in step with the
 * rest of the public surface:
 *
 *  - `entry`: status `published` and `published_at` not in the future
 *    (null counts as live, matching the QueryEngine's published gate);
 *  - `shop_product`: status `active`;
 *  - `shop_variant`: the variant and its product both `active`.
 *
 * Each returns a subquery selecting the visible ids (column `id`) at
 * the given ISO time. Raw table names keep this module free of a
 * shop-plugin import; the shop tables are created by the core
 * migrations, so the subqueries are valid on every install.
 */
const PUBLIC_VISIBILITY: Record<string, (now: string) => SQL> = {
  entry: (now) =>
    sql`SELECT e.id AS id FROM entries e WHERE e.status = 'published' AND (e.published_at IS NULL OR e.published_at <= ${now})`,
  shop_product: () =>
    sql`SELECT p.id AS id FROM shop_products p WHERE p.status = 'active'`,
  shop_variant: () =>
    sql`SELECT v.id AS id FROM shop_product_variants v JOIN shop_products p ON p.id = v.product_id WHERE v.status = 'active' AND p.status = 'active'`,
};

/** Entity types served by `/api/public/specs/*`. */
export const PUBLIC_SPEC_ENTITY_TYPES: ReadonlySet<string> = new Set(
  Object.keys(PUBLIC_VISIBILITY),
);

/**
 * Site setting holding the spec family every shop product inherits
 * unless it has its own (#194). A plain JSON string in `site_settings`,
 * so no migration.
 */
export const SHOP_SPEC_FAMILY_SETTING = "shop.specFamilyKey";

export async function readShopSpecFamily(
  d1: D1Database,
): Promise<string | null> {
  try {
    const row = await d1
      .prepare(`SELECT value FROM site_settings WHERE key = ?1`)
      .bind(SHOP_SPEC_FAMILY_SETTING)
      .first<{ value: string }>();
    if (!row?.value) return null;
    const v = JSON.parse(row.value);
    return typeof v === "string" && v ? v : null;
  } catch {
    return null;
  }
}

export async function saveShopSpecFamily(
  d1: D1Database,
  familyKey: string | null,
): Promise<void> {
  if (!familyKey) {
    await d1
      .prepare(`DELETE FROM site_settings WHERE key = ?1`)
      .bind(SHOP_SPEC_FAMILY_SETTING)
      .run();
    return;
  }
  await d1
    .prepare(
      `INSERT INTO site_settings (key, value) VALUES (?1, ?2)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .bind(SHOP_SPEC_FAMILY_SETTING, JSON.stringify(familyKey))
    .run();
}

/** Family rows first in family order, then the rest in definition order. */
function familyComparator(rank: Map<string, number>) {
  return (
    a: { attributeKey: string; position: number },
    b: { attributeKey: string; position: number },
  ) => {
    const ra = rank.get(a.attributeKey) ?? Number.POSITIVE_INFINITY;
    const rb = rank.get(b.attributeKey) ?? Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra < rb ? -1 : 1;
    return (
      a.position - b.position || a.attributeKey.localeCompare(b.attributeKey)
    );
  };
}

/**
 * Family-order grouping: rows in the family's sort order (attributes
 * the family does not declare after, in definition order), groups in
 * the order of their first row.
 */
function familyOrderGroups(
  rows: ResolvedValue[],
  rank: Map<string, number>,
): DatasheetGroup[] {
  const byGroup = new Map<string | null, ResolvedValue[]>();
  for (const row of [...rows].sort(familyComparator(rank))) {
    const list = byGroup.get(row.groupKey) ?? [];
    list.push(row);
    byGroup.set(row.groupKey, list);
  }
  // Map insertion order = the group of the earliest family row.
  return Array.from(byGroup.entries()).map(([groupKey, groupRows]) => ({
    groupKey,
    rows: groupRows,
  }));
}

/**
 * One language's rows (#386): per attribute and qualifier, the rows in
 * `wanted`, else the non-localized ones, else `fallback`'s. Rows that
 * are not per-language pass through.
 */
function pickLocale(
  rows: ResolvedValue[],
  wanted: string,
  fallback: string,
): ResolvedValue[] {
  const bySlot = new Map<string, ResolvedValue[]>();
  for (const r of rows) {
    const k = `${r.attributeKey}|${r.qualifier ?? ""}`;
    const list = bySlot.get(k) ?? [];
    list.push(r);
    bySlot.set(k, list);
  }
  const out: ResolvedValue[] = [];
  for (const list of bySlot.values()) {
    const choices = [wanted, null, fallback].map((l) =>
      list.filter((r) => r.locale === l),
    );
    out.push(...(choices.find((c) => c.length > 0) ?? list.slice(0, 1)));
  }
  return out;
}

/** Definition-order grouping: the datasheet shape without a family. */
function definitionOrderGroups(rows: ResolvedValue[]): DatasheetGroup[] {
  const byGroup = new Map<string | null, ResolvedValue[]>();
  for (const row of rows) {
    const list = byGroup.get(row.groupKey) ?? [];
    list.push(row);
    byGroup.set(row.groupKey, list);
  }
  return (
    Array.from(byGroup.entries())
      .map(([groupKey, groupRows]) => ({
        groupKey,
        rows: groupRows.sort(
          (a, b) =>
            a.position - b.position ||
            a.attributeKey.localeCompare(b.attributeKey),
        ),
      }))
      // Ungrouped rows last — a named group is more specific than none.
      .sort((a, b) => {
        if (a.groupKey === null) return 1;
        if (b.groupKey === null) return -1;
        return a.groupKey.localeCompare(b.groupKey);
      })
  );
}

export class AttributeService {
  private db: ReturnType<typeof drizzle>;

  constructor(
    private readonly d1: D1Database,
    private readonly opts: {
      supportedLocales: readonly string[];
      defaultLocale: string;
    },
  ) {
    this.db = drizzle(d1);
  }

  private now() {
    return new Date().toISOString();
  }

  // ─── Definitions ──────────────────────────────────────────

  async createAttribute(
    input: CreateAttributeInput,
  ): Promise<AttributeDefinition> {
    assertValidKey(input.key, "attribute key");

    if (!ATTRIBUTE_DATA_TYPES.includes(input.dataType)) {
      throw new AttributeError(
        `Unknown data type "${input.dataType}"`,
        "INVALID_DATA_TYPE",
      );
    }

    // A measurement without a family has no canonical unit, so its
    // values could never be compared — which is the only reason the type
    // exists. Reject at definition time rather than on first write.
    let measureFamily: MeasureFamily | null = null;
    let standardUnit: string | null = null;
    if (input.dataType === "measurement") {
      if (!input.measureFamily) {
        throw new AttributeError(
          `Attribute "${input.key}" is a measurement and requires measureFamily (one of: ${Object.keys(FAMILIES).join(", ")})`,
          "INVALID_CONFIG",
        );
      }
      if (!isMeasureFamily(input.measureFamily)) {
        throw new AttributeError(
          `Unknown measure family "${input.measureFamily}"`,
          "UNKNOWN_FAMILY",
        );
      }
      measureFamily = input.measureFamily;
      standardUnit = FAMILIES[measureFamily].standardUnit;
    } else if (input.measureFamily) {
      throw new AttributeError(
        `measureFamily is only valid for measurement attributes, not "${input.dataType}"`,
        "INVALID_CONFIG",
      );
    }

    const needsOptions =
      input.dataType === "select" || input.dataType === "multiselect";
    if (needsOptions) {
      if (!input.options?.length) {
        throw new AttributeError(
          `Attribute "${input.key}" is a ${input.dataType} and requires a non-empty options array`,
          "INVALID_CONFIG",
        );
      }
      const seen = new Set(input.options);
      if (seen.size !== input.options.length) {
        throw new AttributeError(
          `Attribute "${input.key}" has duplicate options`,
          "INVALID_CONFIG",
        );
      }
      for (const option of input.options) assertValidKey(option, "option key");
    } else if (input.options?.length) {
      throw new AttributeError(
        `options is only valid for select/multiselect, not "${input.dataType}"`,
        "INVALID_CONFIG",
      );
    }

    const existing = await this.db
      .select({ id: attributeDefinitions.id })
      .from(attributeDefinitions)
      .where(eq(attributeDefinitions.key, input.key))
      .limit(1)
      .get();
    if (existing) {
      throw new AttributeError(
        `An attribute with key "${input.key}" already exists`,
        "DUPLICATE_KEY",
      );
    }

    const id = nanoid();
    const now = this.now();
    await this.db.insert(attributeDefinitions).values({
      id,
      key: input.key,
      dataType: input.dataType,
      measureFamily,
      standardUnit,
      optionsJson: needsOptions ? JSON.stringify(input.options) : null,
      groupKey: input.groupKey ?? null,
      position: input.position ?? 0,
      createdBy: input.createdBy ?? null,
      createdAt: now,
      updatedAt: now,
    });

    for (const [locale, l] of Object.entries(input.labels ?? {})) {
      if (!this.opts.supportedLocales.includes(locale)) continue;
      await this.db.insert(attributeDefinitionLocalizations).values({
        id: nanoid(),
        attributeId: id,
        locale,
        label: l.label,
        description: l.description ?? null,
        optionLabelsJson: null,
      });
    }

    return (await this.db
      .select()
      .from(attributeDefinitions)
      .where(eq(attributeDefinitions.id, id))
      .get())!;
  }

  async listAttributes(): Promise<AttributeDefinition[]> {
    return this.db
      .select()
      .from(attributeDefinitions)
      .orderBy(
        asc(attributeDefinitions.position),
        asc(attributeDefinitions.key),
      )
      .all();
  }

  async getAttributeByKey(key: string): Promise<AttributeDefinition | null> {
    return (
      (await this.db
        .select()
        .from(attributeDefinitions)
        .where(eq(attributeDefinitions.key, key))
        .limit(1)
        .get()) ?? null
    );
  }

  /**
   * How many stored values reference an attribute, and on how many
   * entities (#194). What a delete would destroy, so the admin can say so.
   */
  async attributeUsage(
    key: string,
  ): Promise<{ values: number; entities: number }> {
    const attr = await this.getAttributeByKey(key);
    if (!attr) return { values: 0, entities: 0 };
    const row = await this.db
      .select({
        values: sql<number>`count(*)`,
        entities: sql<number>`count(DISTINCT ${attributeValues.entityType} || ':' || ${attributeValues.entityId})`,
      })
      .from(attributeValues)
      .where(eq(attributeValues.attributeId, attr.id))
      .get();
    return {
      values: Number(row?.values ?? 0),
      entities: Number(row?.entities ?? 0),
    };
  }

  /**
   * Stored-value counts for every attribute in one query, keyed by
   * attribute key — the /admin/specs table shows it per row.
   */
  async usageByAttribute(): Promise<Map<string, number>> {
    const rows = await this.db
      .select({
        key: attributeDefinitions.key,
        values: sql<number>`count(*)`,
      })
      .from(attributeValues)
      .innerJoin(
        attributeDefinitions,
        eq(attributeDefinitions.id, attributeValues.attributeId),
      )
      .groupBy(attributeDefinitions.key)
      .all();
    return new Map(rows.map((r) => [r.key, Number(r.values)]));
  }

  /**
   * Up to `limit` entities that carry a value for this attribute, so a
   * refused delete can point at where the values live.
   */
  async entitiesWithValues(
    key: string,
    limit = 10,
  ): Promise<{ entityType: string; entityId: string }[]> {
    const attr = await this.getAttributeByKey(key);
    if (!attr) return [];
    return this.db
      .selectDistinct({
        entityType: attributeValues.entityType,
        entityId: attributeValues.entityId,
      })
      .from(attributeValues)
      .where(eq(attributeValues.attributeId, attr.id))
      .orderBy(asc(attributeValues.entityType), asc(attributeValues.entityId))
      .limit(limit)
      .all();
  }

  /**
   * Delete a definition. Refuses while any family still declares it, and
   * (#194) while any value is stored for it: the FK cascade on
   * attribute_values would otherwise destroy every value silently and
   * unrecoverably. The caller clears the values first (each entity's
   * spec panel) or renames the attribute instead.
   */
  async deleteAttribute(key: string): Promise<void> {
    const attr = await this.getAttributeByKey(key);
    if (!attr) {
      throw new AttributeError(
        `Unknown attribute "${key}"`,
        "UNKNOWN_ATTRIBUTE",
      );
    }
    const uses = await this.db
      .select({ familyId: familyAttributes.familyId })
      .from(familyAttributes)
      .where(eq(familyAttributes.attributeId, attr.id))
      .all();
    if (uses.length > 0) {
      throw new AttributeError(
        `Cannot delete "${key}" — still declared by ${uses.length} family/families. Remove it from them first.`,
        "IN_USE",
      );
    }
    const usage = await this.attributeUsage(key);
    if (usage.values > 0) {
      throw new AttributeError(
        `Cannot delete "${key}" — ${usage.values} stored value(s) on ${usage.entities} item(s) use it. Remove those values first, or rename the attribute instead.`,
        "HAS_VALUES",
        usage,
      );
    }
    await this.db
      .delete(attributeDefinitions)
      .where(eq(attributeDefinitions.id, attr.id));
  }

  /**
   * Rename an attribute's machine key (#194). Values, family membership
   * and labels all reference `attribute_id`, so this is one UPDATE and
   * no data moves — the supported way to fix a key that baked a
   * qualifier in (`nominal_speed_50_60_hz` → `nominal_speed`).
   */
  async renameAttribute(oldKey: string, newKey: string): Promise<void> {
    assertValidKey(newKey, "attribute key");
    const attr = await this.getAttributeByKey(oldKey);
    if (!attr) {
      throw new AttributeError(
        `Unknown attribute "${oldKey}"`,
        "UNKNOWN_ATTRIBUTE",
      );
    }
    if (oldKey === newKey) return;
    if (await this.getAttributeByKey(newKey)) {
      throw new AttributeError(
        `An attribute with key "${newKey}" already exists`,
        "DUPLICATE_KEY",
      );
    }
    await this.db
      .update(attributeDefinitions)
      .set({ key: newKey, updatedAt: this.now() })
      .where(eq(attributeDefinitions.id, attr.id));
  }

  /**
   * Per-locale labels for every attribute, keyed by attribute key, in
   * one query. Missing translations are simply absent; callers fall back
   * to the key.
   */
  async attributeLabels(locale: string): Promise<Map<string, string>> {
    const rows = await this.db
      .select({
        key: attributeDefinitions.key,
        label: attributeDefinitionLocalizations.label,
      })
      .from(attributeDefinitionLocalizations)
      .innerJoin(
        attributeDefinitions,
        eq(
          attributeDefinitions.id,
          attributeDefinitionLocalizations.attributeId,
        ),
      )
      .where(eq(attributeDefinitionLocalizations.locale, locale))
      .all();
    return new Map(rows.map((r) => [r.key, r.label]));
  }

  // ─── Families ─────────────────────────────────────────────

  async createFamily(input: {
    key: string;
    labels?: Record<string, string>;
    description?: string;
    createdBy?: string;
  }) {
    assertValidKey(input.key, "family key");
    const existing = await this.db
      .select({ id: attributeFamilies.id })
      .from(attributeFamilies)
      .where(eq(attributeFamilies.key, input.key))
      .limit(1)
      .get();
    if (existing) {
      throw new AttributeError(
        `A family with key "${input.key}" already exists`,
        "DUPLICATE_KEY",
      );
    }
    const id = nanoid();
    const now = this.now();
    await this.db.insert(attributeFamilies).values({
      id,
      key: input.key,
      labelsJson: input.labels ? JSON.stringify(input.labels) : null,
      description: input.description ?? null,
      createdBy: input.createdBy ?? null,
      createdAt: now,
      updatedAt: now,
    });
    return (await this.db
      .select()
      .from(attributeFamilies)
      .where(eq(attributeFamilies.id, id))
      .get())!;
  }

  /** All families, alphabetically — the admin index needs the full set. */
  async listFamilies() {
    return this.db
      .select()
      .from(attributeFamilies)
      .orderBy(asc(attributeFamilies.key))
      .all();
  }

  /**
   * Add an attribute to a family.
   *
   * Enforces Akeneo's variant-axis rule: an axis must be structured
   * (select / measurement / boolean). A free-text axis can't reliably
   * group siblings — "1.5kW" and "1.5 kW" would be different variants.
   */
  async addAttributeToFamily(
    familyKey: string,
    attributeKey: string,
    opts: {
      required?: boolean;
      sortOrder?: number;
      isVariantAxis?: boolean;
    } = {},
  ): Promise<void> {
    const family = await this.requireFamily(familyKey);
    const attr = await this.getAttributeByKey(attributeKey);
    if (!attr) {
      throw new AttributeError(
        `Unknown attribute "${attributeKey}"`,
        "UNKNOWN_ATTRIBUTE",
      );
    }

    if (opts.isVariantAxis) {
      const structured: AttributeDataType[] = [
        "select",
        "measurement",
        "boolean",
      ];
      if (!structured.includes(attr.dataType)) {
        throw new AttributeError(
          `"${attributeKey}" is a ${attr.dataType} and cannot be a variant axis — axes must be select, measurement or boolean so siblings group reliably`,
          "INVALID_VARIANT_AXIS",
        );
      }
    }

    // No explicit position → append after the family's last attribute
    // (#194), so adding never silently reorders the datasheet.
    let sortOrder = opts.sortOrder;
    if (sortOrder === undefined) {
      const last = await this.db
        .select({ max: sql<number | null>`max(${familyAttributes.sortOrder})` })
        .from(familyAttributes)
        .where(eq(familyAttributes.familyId, family.id))
        .get();
      sortOrder = last?.max == null ? 10 : Number(last.max) + 10;
    }

    await this.db
      .insert(familyAttributes)
      .values({
        familyId: family.id,
        attributeId: attr.id,
        required: opts.required ?? false,
        sortOrder,
        isVariantAxis: opts.isVariantAxis ?? false,
        createdAt: this.now(),
      })
      .onConflictDoNothing();
  }

  /** Bind an entity to a family. Replaces any existing binding. */
  async assignFamily(
    entityType: string,
    entityId: string,
    familyKey: string,
  ): Promise<void> {
    const family = await this.requireFamily(familyKey);
    await this.db
      .delete(entityFamilies)
      .where(
        and(
          eq(entityFamilies.entityType, entityType),
          eq(entityFamilies.entityId, entityId),
        ),
      );
    await this.db.insert(entityFamilies).values({
      entityType,
      entityId,
      familyId: family.id,
      createdAt: this.now(),
    });
  }

  /** Drop an entity's own family binding, so it inherits again (#194). */
  async unassignFamily(entityType: string, entityId: string): Promise<void> {
    await this.db
      .delete(entityFamilies)
      .where(
        and(
          eq(entityFamilies.entityType, entityType),
          eq(entityFamilies.entityId, entityId),
        ),
      );
  }

  /**
   * The family an entity carries, and where that came from (#194):
   *
   *   1. its own `entity_families` row (a per-entry override), else
   *   2. `declaredFamilyKey` — the collection's declaration, if that
   *      family still exists, else
   *   3. none — the spec panel stays unscoped.
   */
  async resolveEntityFamily(
    entityType: string,
    entityId: string,
    declaredFamilyKey?: string | null,
  ): Promise<{
    familyKey: string | null;
    source: "entity" | "declared" | null;
    /** The entity's own override, whatever the declaration says. */
    overrideKey: string | null;
  }> {
    const own = await this.db
      .select({ key: attributeFamilies.key })
      .from(entityFamilies)
      .innerJoin(
        attributeFamilies,
        eq(attributeFamilies.id, entityFamilies.familyId),
      )
      .where(
        and(
          eq(entityFamilies.entityType, entityType),
          eq(entityFamilies.entityId, entityId),
        ),
      )
      .limit(1)
      .get();
    if (own)
      return { familyKey: own.key, source: "entity", overrideKey: own.key };
    if (declaredFamilyKey && (await this.getFamily(declaredFamilyKey))) {
      return {
        familyKey: declaredFamilyKey,
        source: "declared",
        overrideKey: null,
      };
    }
    return { familyKey: null, source: null, overrideKey: null };
  }

  /**
   * The family an entity's container declares (#194): a registry entry
   * takes its collection's `attribute_family_key`; a shop product (or
   * variant) takes the store-wide default in site settings
   * (`SHOP_SPEC_FAMILY_SETTING`). Null when nothing is declared.
   */
  async declaredFamilyFor(
    entityType: string,
    entityId: string,
  ): Promise<string | null> {
    if (entityType === "entry") {
      const row = await this.d1
        .prepare(
          `SELECT c.attribute_family_key AS k FROM entries e
             JOIN collections c ON c.id = e.collection_id
            WHERE e.id = ?1`,
        )
        .bind(entityId)
        .first<{ k: string | null }>();
      return row?.k ?? null;
    }
    if (entityType === "shop_product") {
      return readShopSpecFamily(this.d1);
    }
    if (entityType === "shop_variant") {
      // #386: a variant follows its product's effective family (the
      // product's own, else the store default), so both panels and the
      // public datasheet line up row for row.
      const productId = await this.variantProductId(entityId);
      const storeDefault = await readShopSpecFamily(this.d1);
      if (!productId) return storeDefault;
      return (
        await this.resolveEntityFamily("shop_product", productId, storeDefault)
      ).familyKey;
    }
    return null;
  }

  /** The product a shop variant belongs to, or null for an unknown id. */
  async variantProductId(variantId: string): Promise<string | null> {
    const row = await this.d1
      .prepare(
        `SELECT product_id AS p FROM shop_product_variants WHERE id = ?1`,
      )
      .bind(variantId)
      .first<{ p: string }>();
    return row?.p ?? null;
  }

  /**
   * How many values each entity stores of its own, in one query (#386:
   * the product page lists variants with their own spec count).
   */
  async ownValueCounts(
    entityType: string,
    entityIds: string[],
  ): Promise<Map<string, number>> {
    const rows = await this.loadChunked(entityIds, (chunk) =>
      this.db
        .select({
          entityId: attributeValues.entityId,
          n: sql<number>`count(*)`,
        })
        .from(attributeValues)
        .where(
          and(
            eq(attributeValues.entityType, entityType),
            inArray(attributeValues.entityId, chunk),
          ),
        )
        .groupBy(attributeValues.entityId)
        .all(),
    );
    return new Map(rows.map((r) => [r.entityId, Number(r.n)]));
  }

  /**
   * Family order for a set of entities (#194): when every entity
   * resolves to the SAME effective family, its attribute keys ranked in
   * the family's sort order. Null when they differ or have none — the
   * reader then keeps definition order.
   */
  async familyRank(
    entityType: string,
    entityIds: string[],
  ): Promise<{ familyKey: string; rank: Map<string, number> } | null> {
    if (entityIds.length === 0) return null;
    let familyKey: string | null = null;
    for (const id of entityIds) {
      const declared = await this.declaredFamilyFor(entityType, id);
      const resolved = await this.resolveEntityFamily(entityType, id, declared);
      if (!resolved.familyKey) return null;
      if (familyKey !== null && resolved.familyKey !== familyKey) return null;
      familyKey = resolved.familyKey;
    }
    if (!familyKey) return null;
    const list = await this.familyAttributeList(familyKey);
    return {
      familyKey,
      rank: new Map(list.map((r, i) => [r.attribute.key, i])),
    };
  }

  /** A family by key, or null. */
  async getFamily(key: string) {
    return (
      (await this.db
        .select()
        .from(attributeFamilies)
        .where(eq(attributeFamilies.key, key))
        .limit(1)
        .get()) ?? null
    );
  }

  /**
   * Take an attribute out of a family (#194). Stored values are kept:
   * they still show on the entity (as "outside this family") and the
   * attribute can be re-added. Deleting the definition stays refused
   * while values exist.
   */
  async removeAttributeFromFamily(
    familyKey: string,
    attributeKey: string,
  ): Promise<void> {
    const family = await this.requireFamily(familyKey);
    const attr = await this.getAttributeByKey(attributeKey);
    if (!attr) {
      throw new AttributeError(
        `Unknown attribute "${attributeKey}"`,
        "UNKNOWN_ATTRIBUTE",
      );
    }
    await this.db
      .delete(familyAttributes)
      .where(
        and(
          eq(familyAttributes.familyId, family.id),
          eq(familyAttributes.attributeId, attr.id),
        ),
      );
  }

  /**
   * Move one attribute a step up or down in its family's datasheet order
   * (#194). Renumbers the whole family to 10, 20, 30… so ties left by the
   * old free-number input resolve into a stable order, and so a later
   * hand-typed sortOrder still has room to land between two rows.
   */
  async moveFamilyAttribute(
    familyKey: string,
    attributeKey: string,
    direction: "up" | "down",
  ): Promise<void> {
    const family = await this.requireFamily(familyKey);
    const list = await this.familyAttributeList(familyKey);
    const from = list.findIndex((r) => r.attribute.key === attributeKey);
    if (from === -1) {
      throw new AttributeError(
        `"${attributeKey}" is not in family "${familyKey}"`,
        "UNKNOWN_ATTRIBUTE",
      );
    }
    const to = direction === "up" ? from - 1 : from + 1;
    if (to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    for (let i = 0; i < list.length; i++) {
      const sortOrder = (i + 1) * 10;
      if (list[i].sortOrder === sortOrder) continue;
      await this.db
        .update(familyAttributes)
        .set({ sortOrder })
        .where(
          and(
            eq(familyAttributes.familyId, family.id),
            eq(familyAttributes.attributeId, list[i].attribute.id),
          ),
        );
    }
  }

  /** Attributes a family declares, in display order. */
  async familyAttributeList(familyKey: string) {
    const family = await this.requireFamily(familyKey);
    return this.db
      .select({
        attribute: attributeDefinitions,
        required: familyAttributes.required,
        sortOrder: familyAttributes.sortOrder,
        isVariantAxis: familyAttributes.isVariantAxis,
      })
      .from(familyAttributes)
      .innerJoin(
        attributeDefinitions,
        eq(attributeDefinitions.id, familyAttributes.attributeId),
      )
      .where(eq(familyAttributes.familyId, family.id))
      .orderBy(asc(familyAttributes.sortOrder), asc(attributeDefinitions.key))
      .all();
  }

  private async requireFamily(key: string) {
    const family = await this.db
      .select()
      .from(attributeFamilies)
      .where(eq(attributeFamilies.key, key))
      .limit(1)
      .get();
    if (!family) {
      throw new AttributeError(
        `Unknown attribute family "${key}"`,
        "UNKNOWN_FAMILY",
      );
    }
    return family;
  }

  // ─── Values ───────────────────────────────────────────────

  /**
   * Validate one value exactly as `setValue` would, without writing
   * (#194 bulk import preview). Throws the same AttributeError.
   */
  async checkValue(attributeKey: string, input: RawValueInput) {
    const attr = await this.getAttributeByKey(attributeKey);
    if (!attr) {
      throw new AttributeError(
        `Unknown attribute "${attributeKey}"`,
        "UNKNOWN_ATTRIBUTE",
      );
    }
    return this.normalizeValue(attr, input);
  }

  /**
   * The stored columns for one value of `attr`, validated (#194). Pure
   * apart from the definition passed in: the bulk import plans many
   * values against one `listAttributes()` read.
   */
  normalizeValue(attr: AttributeDefinition, input: RawValueInput) {
    if (input.kind !== attr.dataType) {
      throw new AttributeError(
        `Attribute "${attr.key}" is a ${attr.dataType}, but a ${input.kind} value was supplied`,
        "INVALID_VALUE",
      );
    }
    return this.buildValueRow(attr, input);
  }

  /**
   * Write many values in a few round trips (#194 bulk import): one upsert
   * per value on the (entity, attribute, locale, qualifier) unique index,
   * sent in D1 batches. Every value is validated before anything is
   * written; a bad one throws and nothing lands.
   */
  async setValuesBatch(
    items: Array<{
      entityType: string;
      entityId: string;
      attributeKey: string;
      input: RawValueInput;
      qualifier?: string;
    }>,
  ): Promise<number> {
    if (items.length === 0) return 0;
    const defs = new Map((await this.listAttributes()).map((a) => [a.key, a]));
    const now = this.now();
    const statements = items.map((it) => {
      const attr = defs.get(it.attributeKey);
      if (!attr) {
        throw new AttributeError(
          `Unknown attribute "${it.attributeKey}"`,
          "UNKNOWN_ATTRIBUTE",
        );
      }
      const row = this.normalizeValue(attr, it.input);
      return this.d1
        .prepare(
          `INSERT INTO attribute_values
             (id, entity_type, entity_id, attribute_id, locale, qualifier,
              value_number_min, value_number_max, value_unit, value_text,
              value_json, value_bool, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)
           ON CONFLICT (entity_type, entity_id, attribute_id, locale, qualifier)
           DO UPDATE SET value_number_min = excluded.value_number_min,
                         value_number_max = excluded.value_number_max,
                         value_unit = excluded.value_unit,
                         value_text = excluded.value_text,
                         value_json = excluded.value_json,
                         value_bool = excluded.value_bool,
                         updated_at = excluded.updated_at`,
        )
        .bind(
          nanoid(),
          it.entityType,
          it.entityId,
          attr.id,
          row.locale ?? NON_LOCALIZED_SENTINEL,
          it.qualifier || UNQUALIFIED_SENTINEL,
          row.valueNumberMin,
          row.valueNumberMax,
          row.valueUnit,
          row.valueText,
          row.valueJson,
          row.valueBool === null ? null : row.valueBool ? 1 : 0,
          now,
        );
    });
    for (let i = 0; i < statements.length; i += BATCH_SIZE) {
      await this.d1.batch(statements.slice(i, i + BATCH_SIZE));
    }
    return statements.length;
  }

  /**
   * Set one attribute value, normalizing measurements on the way in.
   *
   * Upsert on (entityType, entityId, attributeId, locale) — the unique
   * index makes a repeated write an update rather than a duplicate row.
   */
  /**
   * Write one value.
   *
   * `qualifier` (#98) lets one attribute hold several context-keyed
   * values — a 50 Hz and a 60 Hz speed sit alongside each other rather
   * than the second overwriting the first, because the qualifier is part
   * of the uniqueness key.
   */
  async setValue(
    entityType: string,
    entityId: string,
    attributeKey: string,
    input: RawValueInput,
    /** Context key (#98) — '50hz'. Omit for an unqualified value. */
    qualifier?: string,
  ): Promise<void> {
    const attr = await this.getAttributeByKey(attributeKey);
    if (!attr) {
      throw new AttributeError(
        `Unknown attribute "${attributeKey}"`,
        "UNKNOWN_ATTRIBUTE",
      );
    }
    if (input.kind !== attr.dataType) {
      throw new AttributeError(
        `Attribute "${attributeKey}" is a ${attr.dataType}, but a ${input.kind} value was supplied`,
        "INVALID_VALUE",
      );
    }

    const row = this.buildValueRow(attr, input);
    // Never NULL — see NON_LOCALIZED_SENTINEL. A NULL here would make the
    // (entity, attribute, locale) unique index inert in SQLite.
    const locale = row.locale ?? NON_LOCALIZED_SENTINEL;
    // Never NULL, for the same reason as locale — see
    // UNQUALIFIED_SENTINEL.
    const qual = qualifier ?? UNQUALIFIED_SENTINEL;
    const now = this.now();

    const existing = await this.db
      .select({ id: attributeValues.id })
      .from(attributeValues)
      .where(
        and(
          eq(attributeValues.entityType, entityType),
          eq(attributeValues.entityId, entityId),
          eq(attributeValues.attributeId, attr.id),
          eq(attributeValues.locale, locale),
          eq(attributeValues.qualifier, qual),
        ),
      )
      .limit(1)
      .get();

    if (existing) {
      await this.db
        .update(attributeValues)
        .set({ ...row, locale, qualifier: qual, updatedAt: now })
        .where(eq(attributeValues.id, existing.id));
      return;
    }

    await this.db.insert(attributeValues).values({
      id: nanoid(),
      entityType,
      entityId,
      attributeId: attr.id,
      ...row,
      locale,
      qualifier: qual,
      createdAt: now,
      updatedAt: now,
    });
  }

  /**
   * Delete one value row — the exact (entity, attribute, locale,
   * qualifier) tuple, mirroring setValue's identity.
   *
   * The sentinels matter here: an unqualified value is stored with
   * `UNQUALIFIED_SENTINEL`, not NULL, so "remove the unqualified value"
   * must target the sentinel row and must NOT touch the '50hz' sibling —
   * and vice versa. Deleting by (entity, attribute) alone would wipe
   * every qualified variant when the editor removed just one.
   */
  async removeValue(
    entityType: string,
    entityId: string,
    attributeKey: string,
    /** Context key ('50hz'). Omit to target the unqualified row. */
    qualifier?: string,
    /** Locale, for localized text values. Omit for non-localized rows. */
    locale?: string,
  ): Promise<void> {
    const attr = await this.getAttributeByKey(attributeKey);
    if (!attr) {
      throw new AttributeError(
        `Unknown attribute "${attributeKey}"`,
        "UNKNOWN_ATTRIBUTE",
      );
    }
    await this.db
      .delete(attributeValues)
      .where(
        and(
          eq(attributeValues.entityType, entityType),
          eq(attributeValues.entityId, entityId),
          eq(attributeValues.attributeId, attr.id),
          eq(attributeValues.locale, locale ?? NON_LOCALIZED_SENTINEL),
          eq(attributeValues.qualifier, qualifier ?? UNQUALIFIED_SENTINEL),
        ),
      );
  }

  /**
   * Every raw value on one entity, display-resolved but NOT grouped —
   * the shape a value EDITOR needs, where datasheet() doesn't fit:
   * editing must see the locale and qualifier of each row exactly as
   * stored (sentinels mapped back to null) so a remove targets the
   * right row, and must see the range upper bound in the AUTHORED unit.
   */
  async listEntityValues(
    entityType: string,
    entityId: string,
  ): Promise<EntityValueRow[]> {
    const rows = await this.db
      .select({
        attributeId: attributeValues.attributeId,
        locale: attributeValues.locale,
        qualifier: attributeValues.qualifier,
        valueNumberMin: attributeValues.valueNumberMin,
        valueNumberMax: attributeValues.valueNumberMax,
        valueUnit: attributeValues.valueUnit,
        valueText: attributeValues.valueText,
        valueJson: attributeValues.valueJson,
        valueBool: attributeValues.valueBool,
        key: attributeDefinitions.key,
        dataType: attributeDefinitions.dataType,
        measureFamily: attributeDefinitions.measureFamily,
        groupKey: attributeDefinitions.groupKey,
        position: attributeDefinitions.position,
      })
      .from(attributeValues)
      .innerJoin(
        attributeDefinitions,
        eq(attributeDefinitions.id, attributeValues.attributeId),
      )
      .where(
        and(
          eq(attributeValues.entityType, entityType),
          eq(attributeValues.entityId, entityId),
        ),
      )
      .orderBy(
        asc(attributeDefinitions.position),
        asc(attributeDefinitions.key),
      )
      .all();

    return rows.map((r) => ({
      attributeKey: r.key,
      attributeId: r.attributeId,
      dataType: r.dataType,
      locale: r.locale === NON_LOCALIZED_SENTINEL ? null : r.locale,
      qualifier: r.qualifier === UNQUALIFIED_SENTINEL ? null : r.qualifier,
      displayValue: this.displayValueOf(r),
      displayValueMax: this.displayValueMaxOf(r),
      unit: r.valueUnit,
      standardValue: r.valueNumberMin,
      standardValueMax: r.valueNumberMax,
      groupKey: r.groupKey,
      position: r.position,
    }));
  }

  /**
   * Range upper bound converted back into the authored unit, or null
   * when the value is a scalar — so the editor renders "22–25 kg" while
   * a plain "25 kg" never shows a spurious dash.
   */
  private displayValueMaxOf(r: {
    dataType: AttributeDataType;
    valueNumberMin: number | null;
    valueNumberMax: number | null;
    valueUnit: string | null;
    measureFamily: string | null;
  }): number | null {
    if (
      r.valueNumberMax === null ||
      r.valueNumberMin === null ||
      r.valueNumberMax === r.valueNumberMin
    ) {
      return null;
    }
    if (r.dataType === "number") return r.valueNumberMax;
    if (r.dataType !== "measurement") return null;
    if (!r.valueUnit || !r.measureFamily || !isMeasureFamily(r.measureFamily)) {
      return r.valueNumberMax;
    }
    const factor = FAMILIES[r.measureFamily].units[r.valueUnit]?.factor;
    if (!factor) return r.valueNumberMax;
    // Same float-noise trim as displayValueOf, for the same reason.
    return Number((r.valueNumberMax / factor).toPrecision(12));
  }

  /**
   * Translate a typed input into the table's columns.
   *
   * For a measurement this is where unit normalization happens: the
   * canonical interval goes to `valueNumberMin`/`Max` and the unit is
   * preserved in `valueUnit`, so faceting is correct and display is
   * faithful.
   */
  private buildValueRow(attr: AttributeDefinition, input: RawValueInput) {
    const base = {
      locale: null as string | null,
      valueNumberMin: null as number | null,
      valueNumberMax: null as number | null,
      valueUnit: null as string | null,
      valueText: null as string | null,
      valueJson: null as string | null,
      valueBool: null as boolean | null,
    };

    switch (input.kind) {
      case "number": {
        if (!Number.isFinite(input.value)) {
          throw new AttributeError(
            `Attribute "${attr.key}" requires a finite number`,
            "INVALID_VALUE",
          );
        }
        const max = input.max ?? input.value;
        if (!Number.isFinite(max)) {
          throw new AttributeError(
            `Attribute "${attr.key}" range max must be a finite number`,
            "INVALID_VALUE",
          );
        }
        if (max < input.value) {
          throw new AttributeError(
            `Attribute "${attr.key}" range is inverted (${input.value} > ${max})`,
            "INVALID_VALUE",
          );
        }
        // A scalar sets both bounds equal, so every read path is a single
        // overlap test and never has to branch on "is this a range?".
        return { ...base, valueNumberMin: input.value, valueNumberMax: max };
      }

      case "measurement": {
        if (!attr.measureFamily || !isMeasureFamily(attr.measureFamily)) {
          throw new AttributeError(
            `Attribute "${attr.key}" has no valid measure family`,
            "INVALID_CONFIG",
          );
        }
        if (!input.unit) {
          throw new AttributeError(
            `Attribute "${attr.key}" is a measurement and requires a unit`,
            "MISSING_UNIT",
          );
        }
        try {
          const lo = normalize(attr.measureFamily, input.value, input.unit);
          // Both bounds normalize through the SAME family+unit, so a
          // range authored in m3/min compares correctly against one
          // authored in m3/h.
          const hi =
            input.max === undefined
              ? lo
              : normalize(attr.measureFamily, input.max, input.unit);
          if (hi.standardValue < lo.standardValue) {
            throw new AttributeError(
              `Attribute "${attr.key}" range is inverted (${input.value} > ${input.max} ${input.unit})`,
              "INVALID_VALUE",
            );
          }
          return {
            ...base,
            // Canonical interval — what every query compares on.
            valueNumberMin: lo.standardValue,
            valueNumberMax: hi.standardValue,
            // Authored unit — what the datasheet renders.
            valueUnit: lo.unit,
          };
        } catch (err) {
          if (err instanceof UnitError) {
            throw new AttributeError(
              err.message,
              err.code === "UNKNOWN_UNIT" ? "UNKNOWN_UNIT" : "INVALID_VALUE",
            );
          }
          throw err;
        }
      }

      case "select": {
        const options = this.optionsOf(attr);
        if (!options.includes(input.option)) {
          throw new AttributeError(
            `"${input.option}" is not an option of "${attr.key}" (${options.join(", ")})`,
            "INVALID_VALUE",
          );
        }
        return { ...base, valueText: input.option };
      }

      case "multiselect": {
        const options = this.optionsOf(attr);
        const unique = Array.from(new Set(input.options));
        for (const o of unique) {
          if (!options.includes(o)) {
            throw new AttributeError(
              `"${o}" is not an option of "${attr.key}" (${options.join(", ")})`,
              "INVALID_VALUE",
            );
          }
        }
        return { ...base, valueJson: JSON.stringify(unique) };
      }

      case "boolean":
        return { ...base, valueBool: input.value };

      case "text": {
        if (
          input.locale &&
          !this.opts.supportedLocales.includes(input.locale)
        ) {
          throw new AttributeError(
            `Unsupported locale "${input.locale}"`,
            "INVALID_VALUE",
          );
        }
        return {
          ...base,
          locale: input.locale ?? null,
          valueText: input.value,
        };
      }
    }
  }

  private optionsOf(attr: AttributeDefinition): string[] {
    if (!attr.optionsJson) return [];
    try {
      const parsed = JSON.parse(attr.optionsJson);
      return Array.isArray(parsed) ? (parsed as string[]) : [];
    } catch {
      return [];
    }
  }

  // ─── Read: datasheet / compare / facet ────────────────────

  /**
   * One entity's specs, grouped for rendering (#88 §C.3).
   *
   * Two queries total regardless of attribute count: values joined to
   * their definitions, plus labels for the requested locale.
   */
  async datasheet(
    entityType: string,
    entityId: string,
    locale?: string,
  ): Promise<DatasheetGroup[]> {
    return (await this.datasheetWithFamily(entityType, entityId, locale))
      .groups;
  }

  /**
   * `datasheet()` plus the family that ordered it (#194). With an
   * effective family, rows follow the family's sort order (attributes the
   * family does not declare come after, in definition order) and groups
   * follow their first row. Without one, definition order as before.
   */
  async datasheetWithFamily(
    entityType: string,
    entityId: string,
    locale?: string,
  ): Promise<{ familyKey: string | null; groups: DatasheetGroup[] }> {
    const [resolved, family] = await Promise.all([
      this.resolveValues(entityType, [entityId], locale),
      this.familyRank(entityType, [entityId]),
    ]);
    const rows = resolved.get(entityId) ?? [];
    if (family) {
      return {
        familyKey: family.familyKey,
        groups: familyOrderGroups(rows, family.rank),
      };
    }
    return { familyKey: null, groups: definitionOrderGroups(rows) };
  }

  /**
   * The storefront's datasheets for one product's variants (#386), keyed
   * by variant id: each variant's own values with the product's filling
   * every gap, in the product's family order. Per-language text is
   * narrowed to `locale` (else the non-localized value, else the default
   * locale), since a page shows one language. Variants with no values at
   * all are left out.
   */
  async variantDatasheets(
    productId: string,
    variantIds: string[],
    locale?: string,
  ): Promise<Record<string, DatasheetGroup[]>> {
    const wanted = locale ?? this.opts.defaultLocale;
    const storeDefault = await readShopSpecFamily(this.d1);
    const [resolved, family] = await Promise.all([
      this.resolveValues("shop_variant", variantIds, wanted),
      this.resolveEntityFamily("shop_product", productId, storeDefault),
    ]);
    const rank = family.familyKey
      ? new Map(
          (await this.familyAttributeList(family.familyKey)).map((r, i) => [
            r.attribute.key,
            i,
          ]),
        )
      : null;
    const out: Record<string, DatasheetGroup[]> = {};
    for (const [variantId, rows] of resolved) {
      const shown = pickLocale(rows, wanted, this.opts.defaultLocale);
      if (shown.length === 0) continue;
      out[variantId] = rank
        ? familyOrderGroups(shown, rank)
        : definitionOrderGroups(shown);
    }
    return out;
  }

  /**
   * Comparison table: N entities × their union of attributes (#88 §C.3).
   *
   * Returns rows keyed by attribute so a template can render one table
   * row per spec with one column per entity — the shape rich text cannot
   * produce. Attributes absent on an entity come back as null rather
   * than being omitted, so columns stay aligned.
   */
  async compare(
    entityType: string,
    entityIds: string[],
    locale?: string,
  ): Promise<{
    entityIds: string[];
    /** The family shared by every entity, which ordered the rows (#194). */
    familyKey: string | null;
    rows: {
      attributeKey: string;
      label: string;
      groupKey: string | null;
      unit: string | null;
      /** Indexed in step with `entityIds`. */
      values: (ResolvedValue | null)[];
    }[];
  }> {
    const [resolved, family] = await Promise.all([
      this.resolveValues(entityType, entityIds, locale),
      this.familyRank(entityType, entityIds),
    ]);

    // Union of attributes across all entities, keeping definition order.
    const attrOrder = new Map<
      string,
      {
        label: string;
        groupKey: string | null;
        position: number;
        unit: string | null;
      }
    >();
    for (const rows of resolved.values()) {
      for (const r of rows) {
        if (!attrOrder.has(r.attributeKey)) {
          attrOrder.set(r.attributeKey, {
            label: r.label,
            groupKey: r.groupKey,
            position: r.position,
            unit: r.unit,
          });
        }
      }
    }

    // #194: entities that share one family compare in its order.
    const byFamily = family ? familyComparator(family.rank) : null;
    const rows = Array.from(attrOrder.entries())
      .sort(([ka, a], [kb, b]) =>
        byFamily
          ? byFamily(
              { attributeKey: ka, position: a.position },
              { attributeKey: kb, position: b.position },
            )
          : a.position - b.position || ka.localeCompare(kb),
      )
      .map(([attributeKey, meta]) => ({
        attributeKey,
        label: meta.label,
        groupKey: meta.groupKey,
        unit: meta.unit,
        values: entityIds.map(
          (id) =>
            resolved.get(id)?.find((r) => r.attributeKey === attributeKey) ??
            null,
        ),
      }));

    return { entityIds, familyKey: family?.familyKey ?? null, rows };
  }

  /**
   * Faceted filter / sort on one attribute (#88 §C.3).
   *
   * Because both bounds are always standard-unit magnitudes, a range
   * expressed in ANY unit of the family is correct — the bounds are
   * normalized here before comparison, so "100–300 m³/h" and
   * "1.67–5 m³/min" select the same entities.
   */
  async facet(
    attributeKey: string,
    filter:
      | { kind: "range"; min?: number; max?: number; unit?: string }
      | { kind: "option"; options: string[] }
      | { kind: "boolean"; value: boolean },
    opts: {
      entityType?: string;
      limit?: number;
      sort?: "asc" | "desc";
      /**
       * Public API: only entities a visitor could see (published
       * entries, active products / variants) of the public entity types.
       */
      publicOnly?: boolean;
    } = {},
  ): Promise<
    {
      entityType: string;
      entityId: string;
      value: number | string | boolean | null;
    }[]
  > {
    const attr = await this.getAttributeByKey(attributeKey);
    if (!attr) {
      throw new AttributeError(
        `Unknown attribute "${attributeKey}"`,
        "UNKNOWN_ATTRIBUTE",
      );
    }

    const conditions = [eq(attributeValues.attributeId, attr.id)];
    if (opts.entityType) {
      conditions.push(eq(attributeValues.entityType, opts.entityType));
    }
    if (opts.publicOnly) {
      const now = this.now();
      const visible = Object.entries(PUBLIC_VISIBILITY)
        .filter(([type]) => !opts.entityType || type === opts.entityType)
        .map(
          ([type, isVisible]) =>
            sql`(${attributeValues.entityType} = ${type} AND ${attributeValues.entityId} IN (${isVisible(now)}))`,
        );
      if (visible.length === 0) return [];
      conditions.push(sql`(${sql.join(visible, sql` OR `)})`);
    }

    if (filter.kind === "range") {
      if (attr.dataType !== "number" && attr.dataType !== "measurement") {
        throw new AttributeError(
          `Attribute "${attributeKey}" is a ${attr.dataType} and cannot be range-filtered`,
          "INVALID_VALUE",
        );
      }
      // Normalize the bounds into the standard unit so a caller can
      // express the range in whatever unit they think in.
      //
      // A measurement REQUIRES an explicit unit. Silently treating a bare
      // bound as already-canonical is a wrong-results bug, not a
      // convenience: `min=0.1` on a pressure attribute almost certainly
      // means 0.1 mbar, but stored values are pascals, so it would match
      // nothing and report "no results" rather than an error. Demanding
      // the unit makes the caller's intent explicit.
      const isMeasurement =
        attr.dataType === "measurement" &&
        !!attr.measureFamily &&
        isMeasureFamily(attr.measureFamily);

      if (isMeasurement && !filter.unit) {
        throw new AttributeError(
          `Attribute "${attributeKey}" is a measurement (${attr.measureFamily}); a range filter must specify the unit its bounds are in`,
          "MISSING_UNIT",
        );
      }
      if (!isMeasurement && filter.unit) {
        throw new AttributeError(
          `Attribute "${attributeKey}" is a plain ${attr.dataType} and has no units — drop the unit parameter`,
          "INVALID_VALUE",
        );
      }

      const toStandard = (v: number): number =>
        isMeasurement
          ? normalize(
              attr.measureFamily as MeasureFamily,
              v,
              filter.unit as string,
            ).standardValue
          : v;
      // Interval OVERLAP, not a point test (#98): a value whose range is
      // 150-170 must match a 100-160 filter. Note the operands are
      // deliberately crossed — a stored interval overlaps the requested
      // one when its max is at least the requested min AND its min is at
      // most the requested max.
      if (filter.min !== undefined) {
        conditions.push(
          gte(attributeValues.valueNumberMax, toStandard(filter.min)),
        );
      }
      if (filter.max !== undefined) {
        conditions.push(
          lte(attributeValues.valueNumberMin, toStandard(filter.max)),
        );
      }
    } else if (filter.kind === "option") {
      if (filter.options.length === 0) return [];
      conditions.push(inArray(attributeValues.valueText, filter.options));
    } else {
      conditions.push(eq(attributeValues.valueBool, filter.value));
    }

    const order =
      filter.kind === "range"
        ? opts.sort === "desc"
          ? sql`${attributeValues.valueNumberMin} DESC`
          : sql`${attributeValues.valueNumberMin} ASC`
        : sql`${attributeValues.valueText} ASC`;

    const rows = await this.db
      .select({
        entityType: attributeValues.entityType,
        entityId: attributeValues.entityId,
        valueNumberMin: attributeValues.valueNumberMin,
        valueNumberMax: attributeValues.valueNumberMax,
        qualifier: attributeValues.qualifier,
        valueText: attributeValues.valueText,
        valueBool: attributeValues.valueBool,
      })
      .from(attributeValues)
      .where(and(...conditions))
      .orderBy(order)
      .limit(Math.min(500, Math.max(1, opts.limit ?? 100)))
      .all();

    return rows.map((r) => ({
      entityType: r.entityType,
      entityId: r.entityId,
      value: r.valueNumberMin ?? r.valueText ?? r.valueBool ?? null,
    }));
  }

  /**
   * Load and resolve values for a set of entities.
   *
   * Batched: one values+definitions query and one labels query for the
   * whole set, chunked to respect D1's bound-parameter ceiling. This is
   * the shared engine behind datasheet() and compare().
   */
  private async resolveValues(
    entityType: string,
    entityIds: string[],
    locale?: string,
  ): Promise<Map<string, ResolvedValue[]>> {
    const own = await this.resolveOwnValues(entityType, entityIds, locale);
    if (entityType !== "shop_variant" || entityIds.length === 0) return own;
    return this.withProductFallback(entityIds, own, locale);
  }

  /**
   * #386: a variant's datasheet is its own values, plus its product's
   * value for every (attribute, qualifier, locale) the variant leaves
   * unset. Rows carry `inherited` so a client can tell them apart. A
   * variant with no values of its own reads exactly like its product.
   */
  private async withProductFallback(
    variantIds: string[],
    own: Map<string, ResolvedValue[]>,
    locale?: string,
  ): Promise<Map<string, ResolvedValue[]>> {
    const links = await this.loadChunked(variantIds, async (chunk) => {
      const ids = sql.join(
        chunk.map((id) => sql`${id}`),
        sql`, `,
      );
      return this.db.all<{ id: string; productId: string }>(
        sql`SELECT id, product_id AS productId FROM shop_product_variants WHERE id IN (${ids})`,
      );
    });
    const productOf = new Map(links.map((l) => [l.id, l.productId]));
    const productIds = Array.from(new Set(productOf.values()));
    const productRows = await this.resolveOwnValues(
      "shop_product",
      productIds,
      locale,
    );
    const slot = (r: ResolvedValue) =>
      `${r.attributeKey}|${r.qualifier ?? ""}|${r.locale ?? ""}`;

    const out = new Map<string, ResolvedValue[]>();
    for (const variantId of variantIds) {
      const mine = (own.get(variantId) ?? []).map((r) => ({
        ...r,
        inherited: false,
      }));
      const taken = new Set(mine.map(slot));
      const productId = productOf.get(variantId);
      const fallback = (productId ? (productRows.get(productId) ?? []) : [])
        .filter((r) => !taken.has(slot(r)))
        .map((r) => ({ ...r, inherited: true }));
      const rows = [...mine, ...fallback];
      if (rows.length > 0) out.set(variantId, rows);
    }
    return out;
  }

  /** One entity type's own stored values, resolved for rendering. */
  private async resolveOwnValues(
    entityType: string,
    entityIds: string[],
    locale?: string,
  ): Promise<Map<string, ResolvedValue[]>> {
    const out = new Map<string, ResolvedValue[]>();
    if (entityIds.length === 0) return out;

    const wanted = locale ?? this.opts.defaultLocale;

    const rows = await this.loadChunked(entityIds, (chunk) =>
      this.db
        .select({
          entityId: attributeValues.entityId,
          attributeId: attributeValues.attributeId,
          valueNumberMin: attributeValues.valueNumberMin,
          valueNumberMax: attributeValues.valueNumberMax,
          qualifier: attributeValues.qualifier,
          locale: attributeValues.locale,
          valueUnit: attributeValues.valueUnit,
          valueText: attributeValues.valueText,
          valueJson: attributeValues.valueJson,
          valueBool: attributeValues.valueBool,
          key: attributeDefinitions.key,
          dataType: attributeDefinitions.dataType,
          measureFamily: attributeDefinitions.measureFamily,
          groupKey: attributeDefinitions.groupKey,
          position: attributeDefinitions.position,
        })
        .from(attributeValues)
        .innerJoin(
          attributeDefinitions,
          eq(attributeDefinitions.id, attributeValues.attributeId),
        )
        .where(
          and(
            eq(attributeValues.entityType, entityType),
            inArray(attributeValues.entityId, chunk),
          ),
        )
        .all(),
    );
    if (rows.length === 0) return out;

    // Labels for the requested locale, one query for every attribute
    // seen. Falls back to the machine key when a translation is missing,
    // which is more useful than an empty cell.
    const attrIds = Array.from(new Set(rows.map((r) => r.attributeId)));
    const labels = await this.loadChunked(attrIds, (chunk) =>
      this.db
        .select({
          attributeId: attributeDefinitionLocalizations.attributeId,
          label: attributeDefinitionLocalizations.label,
        })
        .from(attributeDefinitionLocalizations)
        .where(
          and(
            inArray(attributeDefinitionLocalizations.attributeId, chunk),
            eq(attributeDefinitionLocalizations.locale, wanted),
          ),
        )
        .all(),
    );
    const labelByAttr = new Map(labels.map((l) => [l.attributeId, l.label]));

    for (const r of rows) {
      const resolved: ResolvedValue = {
        attributeKey: r.key,
        attributeId: r.attributeId,
        dataType: r.dataType,
        label: labelByAttr.get(r.attributeId) ?? r.key,
        groupKey: r.groupKey,
        position: r.position,
        standardValue: r.valueNumberMin,
        standardValueMax: r.valueNumberMax,
        qualifier: r.qualifier === "*" ? null : r.qualifier,
        locale: r.locale === NON_LOCALIZED_SENTINEL ? null : r.locale,
        unit: r.valueUnit,
        measureFamily: r.measureFamily,
        displayValue: this.displayValueOf(r),
      };
      const list = out.get(r.entityId) ?? [];
      list.push(resolved);
      out.set(r.entityId, list);
    }
    return out;
  }

  /**
   * Reconstruct what the editor authored.
   *
   * For a measurement the stored number is in the STANDARD unit, so it
   * must be converted back into `valueUnit` — otherwise a datasheet
   * would print "10 Pa" where the editor wrote "0.1 mbar".
   */
  private displayValueOf(r: {
    dataType: AttributeDataType;
    valueNumberMin: number | null;
    valueNumberMax: number | null;
    valueUnit: string | null;
    valueText: string | null;
    valueJson: string | null;
    valueBool: boolean | null;
    measureFamily: string | null;
  }): ResolvedValue["displayValue"] {
    switch (r.dataType) {
      case "number":
        return r.valueNumberMin;
      case "measurement": {
        if (
          r.valueNumberMin === null ||
          !r.valueUnit ||
          !r.measureFamily ||
          !isMeasureFamily(r.measureFamily)
        ) {
          return r.valueNumberMin;
        }
        const factor = FAMILIES[r.measureFamily].units[r.valueUnit]?.factor;
        if (!factor) return r.valueNumberMin;
        const authored = r.valueNumberMin / factor;
        // Trim float noise from the round-trip (0.1 mbar → 10 Pa → 0.1)
        // without truncating genuinely small vacuum values like 1e-6.
        return Number(authored.toPrecision(12));
      }
      case "select":
      case "text":
        return r.valueText;
      case "multiselect": {
        if (!r.valueJson) return [];
        try {
          const parsed = JSON.parse(r.valueJson);
          return Array.isArray(parsed) ? (parsed as string[]) : [];
        } catch {
          return [];
        }
      }
      case "boolean":
        return r.valueBool;
    }
  }

  /**
   * The subset of `entityIds` a visitor may see through the public specs
   * API, in input order. Unknown entity types see nothing.
   */
  async publicEntityIds(
    entityType: string,
    entityIds: string[],
  ): Promise<string[]> {
    const isVisible = Object.hasOwn(PUBLIC_VISIBILITY, entityType)
      ? PUBLIC_VISIBILITY[entityType]
      : undefined;
    if (!isVisible || entityIds.length === 0) return [];
    const now = this.now();
    const rows = await this.loadChunked(entityIds, async (chunk) => {
      const ids = sql.join(
        chunk.map((id) => sql`${id}`),
        sql`, `,
      );
      return this.db.all<{ id: string }>(
        sql`SELECT x.id AS id FROM (${isVisible(now)}) x WHERE x.id IN (${ids})`,
      );
    });
    const visible = new Set(rows.map((r) => r.id));
    return entityIds.filter((id) => visible.has(id));
  }

  private async loadChunked<T>(
    ids: string[],
    load: (chunk: string[]) => Promise<T[]>,
  ): Promise<T[]> {
    if (ids.length === 0) return [];
    if (ids.length <= D1_MAX_BIND_PARAMS) return load(ids);
    const out: T[] = [];
    for (let i = 0; i < ids.length; i += D1_MAX_BIND_PARAMS) {
      out.push(...(await load(ids.slice(i, i + D1_MAX_BIND_PARAMS))));
    }
    return out;
  }
}
