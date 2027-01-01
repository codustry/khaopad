/**
 * Bulk import of spec values from CSV: shop products (#194) and
 * registry entries (#386). One set of rules; only the matching differs.
 *
 * Same two steps as the products import (#365): `planSpecImport` is
 * read-only and is what the Preview shows; `applySpecImport` takes a
 * fresh plan (re-planned at Apply, so the preview can't go stale) and
 * writes it.
 *
 * One row per value, the shape a catalogue already lives in:
 *
 *   sku,slug,family,attribute,value,max,unit,qualifier,locale
 *   ,drv40,vacuum_pump,ultimate_pressure,0.5,,mbar,,
 *   ,drv40,,nominal_speed,40,,m3/h,50hz,
 *
 * - A row is matched to a product by SKU (any of its variants) or slug.
 *   When both are given they must name the same product.
 * - For registry entries (#386) the columns are `collection,entry,...`:
 *   the collection's API id plus the entry's slug. Entries without a
 *   slug can't be matched.
 * - `family` (optional) sets the product's own spec family.
 * - A blank `value` keeps what is stored. Nothing is ever deleted.
 * - Values are checked by the attribute service, exactly like the spec
 *   panel: units must belong to the measure family, options must be
 *   declared, ranges can't be inverted.
 *
 * Stand-alone: nothing here talks to Tonbab. Specs are the store's own.
 */
import { parseCsvRows } from "$lib/server/seo/redirects";
import { logAudit } from "$lib/server/audit";
import { toCsv } from "$lib/shop/csv";
import {
  AttributeError,
  type AttributeService,
  type RawValueInput,
} from "$lib/server/content/attributes/service";
import {
  NON_LOCALIZED_SENTINEL,
  UNQUALIFIED_SENTINEL,
  type AttributeDefinition,
} from "$lib/server/content/attributes/schema";
import {
  denormalize,
  isMeasureFamily,
} from "$lib/server/content/attributes/units";

export const SPEC_IMPORT_MAX_ROWS = 2000;
export const SPEC_IMPORT_MAX_BYTES = 1_000_000;

export const SPEC_CSV_HEADER = [
  "sku",
  "slug",
  "family",
  "attribute",
  "value",
  "max",
  "unit",
  "qualifier",
  "locale",
] as const;
/** #386: the registry-entry variant of the columns. */
export const ENTRY_SPEC_CSV_HEADER = [
  "collection",
  "entry",
  "family",
  "attribute",
  "value",
  "max",
  "unit",
  "qualifier",
  "locale",
] as const;

/** What a file's rows are matched against. */
export type SpecImportTarget = "product" | "entry";

type Field =
  (typeof SPEC_CSV_HEADER)[number] | (typeof ENTRY_SPEC_CSV_HEADER)[number];

const ENTRY_HEADER_ALIASES: Record<string, Field> = {
  collection: "collection",
  content_type: "collection",
  "content type": "collection",
  entry: "entry",
  entry_slug: "entry",
  slug: "entry",
};

const HEADER_ALIASES: Record<string, Field> = {
  sku: "sku",
  "variant sku": "sku",
  slug: "slug",
  handle: "slug",
  family: "family",
  spec_family: "family",
  attribute: "attribute",
  attribute_key: "attribute",
  key: "attribute",
  value: "value",
  max: "max",
  value_max: "max",
  unit: "unit",
  qualifier: "qualifier",
  locale: "locale",
};

// ─── Parse ──────────────────────────────────────────────────

export type SpecCsvRow = {
  /** 1-based line in the file, header included. */
  line: number;
  sku: string;
  slug: string;
  /** #386, entry files: collection API id and entry slug. */
  collection: string;
  entry: string;
  family: string;
  attribute: string;
  value: string;
  max: string;
  unit: string;
  qualifier: string;
  locale: string;
};

export type SpecParseResult =
  | { ok: true; rows: SpecCsvRow[]; columns: Field[] }
  | {
      ok: false;
      error:
        | "empty"
        | "no_match_column"
        | "no_attribute_column"
        | "too_many_rows"
        | "too_large";
    };

export function parseSpecCsv(
  text: string,
  target: SpecImportTarget = "product",
): SpecParseResult {
  if (text.length > SPEC_IMPORT_MAX_BYTES) {
    return { ok: false, error: "too_large" };
  }
  // A UTF-8 BOM (our own export, Excel) must not hide the first header.
  const table = parseCsvRows(text.replace(/^\uFEFF/, "")).filter((r) =>
    r.some((c) => c.trim() !== ""),
  );
  if (table.length === 0) return { ok: false, error: "empty" };
  const index = new Map<Field, number>();
  const aliases =
    target === "entry"
      ? { ...HEADER_ALIASES, ...ENTRY_HEADER_ALIASES }
      : HEADER_ALIASES;
  table[0].forEach((h, i) => {
    const f = aliases[h.trim().toLowerCase()];
    if (f && !index.has(f)) index.set(f, i);
  });
  const matchable =
    target === "entry"
      ? index.has("collection") && index.has("entry")
      : index.has("sku") || index.has("slug");
  if (!matchable) {
    return { ok: false, error: "no_match_column" };
  }
  if (!index.has("attribute") && !index.has("family")) {
    return { ok: false, error: "no_attribute_column" };
  }
  const body = table.slice(1);
  if (body.length > SPEC_IMPORT_MAX_ROWS) {
    return { ok: false, error: "too_many_rows" };
  }
  const cell = (r: string[], f: Field) => {
    const i = index.get(f);
    const v = i === undefined ? "" : (r[i] ?? "").trim();
    // Undo the export's formula-injection guard ("'-5" → "-5").
    return /^'[=+\-@]/.test(v) ? v.slice(1) : v;
  };
  const rows = body.map((r, i): SpecCsvRow => ({
    line: i + 2,
    sku: cell(r, "sku"),
    slug: cell(r, "slug").toLowerCase(),
    collection: cell(r, "collection"),
    entry: cell(r, "entry").toLowerCase(),
    family: cell(r, "family"),
    attribute: cell(r, "attribute"),
    value: cell(r, "value"),
    max: cell(r, "max"),
    unit: cell(r, "unit"),
    qualifier: cell(r, "qualifier"),
    locale: cell(r, "locale"),
  }));
  return { ok: true, rows, columns: [...index.keys()] };
}

// ─── Cell → typed input ─────────────────────────────────────

/** "1,234.5", "1 234.5", "0.5" → number; NaN for junk; null for blank. */
export function parseNumberCell(raw: string): number | null {
  const s = raw.replace(/[\s_]/g, "");
  if (s === "") return null;
  const plain = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, "") : s;
  if (!/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(plain)) return Number.NaN;
  return Number(plain);
}

const TRUE_WORDS = new Set(["true", "yes", "y", "1", "ใช่", "มี", "จริง"]);
const FALSE_WORDS = new Set(["false", "no", "n", "0", "ไม่", "ไม่ใช่", "ไม่มี"]);

/**
 * The service input for one row's value. Throws AttributeError with a
 * message the preview shows next to the row.
 */
export function inputForRow(
  attr: AttributeDefinition,
  row: Pick<SpecCsvRow, "value" | "max" | "unit" | "locale">,
): RawValueInput {
  const bad = (msg: string) => new AttributeError(msg, "INVALID_VALUE");
  switch (attr.dataType) {
    case "number":
    case "measurement": {
      let value = row.value;
      let maxRaw = row.max;
      let unit = row.unit;
      // "0.5 mbar" in the value cell, unit column blank.
      if (attr.dataType === "measurement" && !unit) {
        const m = /^(\S+?)\s*([^\d\s.,-].*)$/.exec(value);
        if (m) {
          value = m[1];
          unit = m[2].trim();
        }
      }
      // "22-25" or "22–25" with the max column blank: a range.
      if (!maxRaw) {
        const r = /^(-?[\d.,\s]+?)\s*[–-]\s*([\d.,\s]+)$/.exec(value);
        if (r) {
          value = r[1];
          maxRaw = r[2];
        }
      }
      const n = parseNumberCell(value);
      if (n === null || Number.isNaN(n)) {
        throw bad(`"${row.value}" is not a number`);
      }
      const max = parseNumberCell(maxRaw);
      if (Number.isNaN(max)) throw bad(`"${row.max}" is not a number`);
      if (attr.dataType === "number") {
        return { kind: "number", value: n, max: max ?? undefined };
      }
      return { kind: "measurement", value: n, unit, max: max ?? undefined };
    }
    case "select":
      return { kind: "select", option: row.value };
    case "multiselect":
      return {
        kind: "multiselect",
        options: row.value
          .split(/[|;]/)
          .map((o) => o.trim())
          .filter(Boolean),
      };
    case "boolean": {
      const w = row.value.toLowerCase();
      if (TRUE_WORDS.has(w)) return { kind: "boolean", value: true };
      if (FALSE_WORDS.has(w)) return { kind: "boolean", value: false };
      throw bad(`"${row.value}" is not yes or no`);
    }
    case "text":
      return {
        kind: "text",
        value: row.value,
        locale: row.locale || undefined,
      };
    default:
      throw bad(`Unknown data type "${attr.dataType}"`);
  }
}

// ─── Plan ───────────────────────────────────────────────────

export type SpecRowError =
  | "no_key"
  | "entry_not_found"
  | "product_not_found"
  | "key_conflict"
  | "unknown_attribute"
  | "unknown_family"
  | "duplicate"
  | "bad_value";

type StoredValue = {
  locale: string;
  qualifier: string;
  valueNumberMin: number | null;
  valueNumberMax: number | null;
  valueUnit: string | null;
  valueText: string | null;
  valueJson: string | null;
  valueBool: number | boolean | null;
};

export type SpecPlanRow = {
  line: number;
  /** What the file used to name the row: SKU, else slug (entries: collection/slug). */
  ref: string;
  /** Product title, or an entry's title / name / slug. */
  productTitle: string | null;
  kind: "create" | "update" | "unchanged" | "error";
  attribute: string | null;
  attributeLabel: string | null;
  qualifier: string | null;
  locale: string | null;
  /** Stored value as shown today, or null when there is none. */
  from: string | null;
  /** The value the file brings, as it will show. Null = blank cell, kept. */
  to: string | null;
  /** Family change for the product, when the row's `family` differs. */
  family: { from: string | null; to: string } | null;
  error: SpecRowError | null;
  /** The service's own words for a bad value. */
  message: string | null;
  // Internal, for apply. Not sent to the page.
  productId?: string;
  input?: RawValueInput;
};

export type SpecImportPlan = {
  /** `shop_product` or `entry`: what the rows write to. */
  entityType: string;
  rows: SpecPlanRow[];
  counts: Record<SpecPlanRow["kind"], number>;
  /** Products whose own family the import sets. */
  familyChanges: number;
};

/** D1 binds at most 100 parameters per statement. */
const IN_CHUNK = 80;

async function chunked<T>(
  ids: string[],
  run: (chunk: string[], placeholders: string) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    const ph = chunk.map((_, j) => `?${j + 1}`).join(",");
    out.push(...(await run(chunk, ph)));
  }
  return out;
}

function storedDisplay(attr: AttributeDefinition, v: StoredValue): string {
  switch (attr.dataType) {
    case "boolean":
      return v.valueBool ? "yes" : "no";
    case "multiselect": {
      try {
        const list = JSON.parse(v.valueJson ?? "[]");
        return Array.isArray(list) ? list.join(" | ") : "";
      } catch {
        return "";
      }
    }
    case "select":
    case "text":
      return v.valueText ?? "";
    case "number": {
      const lo = v.valueNumberMin;
      const hi = v.valueNumberMax;
      if (lo === null) return "";
      return hi !== null && hi !== lo ? `${lo}–${hi}` : String(lo);
    }
    case "measurement": {
      const lo = v.valueNumberMin;
      const hi = v.valueNumberMax;
      if (lo === null) return "";
      const unit = v.valueUnit;
      const fam = attr.measureFamily;
      const show = (n: number) => {
        if (!unit || !fam || !isMeasureFamily(fam)) return String(n);
        try {
          return String(Number(denormalize(fam, n, unit).toPrecision(12)));
        } catch {
          return String(n);
        }
      };
      const range =
        hi !== null && hi !== lo ? `${show(lo)}–${show(hi)}` : show(lo);
      return unit ? `${range} ${unit}` : range;
    }
    default:
      return "";
  }
}

function inputDisplay(input: RawValueInput): string {
  switch (input.kind) {
    case "number":
      return input.max !== undefined && input.max !== input.value
        ? `${input.value}–${input.max}`
        : String(input.value);
    case "measurement": {
      const range =
        input.max !== undefined && input.max !== input.value
          ? `${input.value}–${input.max}`
          : String(input.value);
      return `${range} ${input.unit}`;
    }
    case "select":
      return input.option;
    case "multiselect":
      return input.options.join(" | ");
    case "boolean":
      return input.value ? "yes" : "no";
    case "text":
      return input.value;
  }
}

function sameStored(
  a: Omit<StoredValue, "locale" | "qualifier">,
  b: Omit<StoredValue, "locale" | "qualifier">,
): boolean {
  const num = (x: number | null) =>
    x === null ? null : Number(x.toPrecision(12));
  const bool = (x: number | boolean | null) => (x === null ? null : Boolean(x));
  return (
    num(a.valueNumberMin) === num(b.valueNumberMin) &&
    num(a.valueNumberMax) === num(b.valueNumberMax) &&
    (a.valueUnit ?? null) === (b.valueUnit ?? null) &&
    (a.valueText ?? null) === (b.valueText ?? null) &&
    (a.valueJson ?? null) === (b.valueJson ?? null) &&
    bool(a.valueBool) === bool(b.valueBool)
  );
}

/** How a file's rows find their entity: ids, titles and the per-row match. */
type Matcher = {
  entityType: string;
  ids: string[];
  titles: Map<string, string>;
  ref: (r: SpecCsvRow) => string;
  match: (r: SpecCsvRow) => { id: string } | { error: SpecRowError };
};

async function productMatcher(
  d1: D1Database,
  rows: SpecCsvRow[],
  locale: string,
): Promise<Matcher> {
  const skus = [...new Set(rows.map((r) => r.sku).filter(Boolean))];
  const slugs = [...new Set(rows.map((r) => r.slug).filter(Boolean))];
  const [bySku, bySlug] = await Promise.all([
    chunked(skus, (chunk, ph) =>
      d1
        .prepare(
          `SELECT v.sku AS sku, v.product_id AS productId FROM shop_product_variants v WHERE v.sku IN (${ph})`,
        )
        .bind(...chunk)
        .all<{ sku: string; productId: string }>()
        .then((r) => r.results ?? []),
    ),
    chunked(slugs, (chunk, ph) =>
      d1
        .prepare(
          `SELECT p.slug AS slug, p.id AS productId FROM shop_products p WHERE p.slug IN (${ph})`,
        )
        .bind(...chunk)
        .all<{ slug: string; productId: string }>()
        .then((r) => r.results ?? []),
    ),
  ]);
  const skuMap = new Map(bySku.map((r) => [r.sku, r.productId]));
  const slugMap = new Map(bySlug.map((r) => [r.slug, r.productId]));
  const ids = [...new Set([...skuMap.values(), ...slugMap.values()])];
  const titles = await chunked(ids, (chunk, ph) =>
    d1
      .prepare(
        `SELECT p.id AS id, coalesce(own.title, en.title, p.slug) AS title
           FROM shop_products p
           LEFT JOIN shop_product_localizations own
             ON own.product_id = p.id AND own.locale = ?${chunk.length + 1}
           LEFT JOIN shop_product_localizations en
             ON en.product_id = p.id AND en.locale = 'en'
          WHERE p.id IN (${ph})`,
      )
      .bind(...chunk, locale)
      .all<{ id: string; title: string }>()
      .then((r) => r.results ?? []),
  );
  return {
    entityType: "shop_product",
    ids,
    titles: new Map(titles.map((t) => [t.id, t.title])),
    ref: (r) => r.sku || r.slug,
    match: (r) => {
      if (!r.sku && !r.slug) return { error: "no_key" };
      const viaSku = r.sku ? skuMap.get(r.sku) : undefined;
      const viaSlug = r.slug ? slugMap.get(r.slug) : undefined;
      if ((r.sku && !viaSku) || (r.slug && !viaSlug)) {
        return { error: "product_not_found" };
      }
      if (viaSku && viaSlug && viaSku !== viaSlug) {
        return { error: "key_conflict" };
      }
      return { id: (viaSku ?? viaSlug)! };
    },
  };
}

/** #386: registry entries, by collection API id + entry slug. */
async function entryMatcher(
  d1: D1Database,
  rows: SpecCsvRow[],
  locale: string,
): Promise<Matcher> {
  const collections = [
    ...new Set(rows.map((r) => r.collection).filter(Boolean)),
  ];
  const found = await chunked(collections, (chunk, ph) =>
    d1
      .prepare(
        `SELECT e.id AS id, c.api_id AS collection, e.slug AS slug,
                coalesce(
                  json_extract(own.data_json, '$.title'), json_extract(own.data_json, '$.name'),
                  json_extract(e.data_json, '$.title'), json_extract(e.data_json, '$.name')
                ) AS title
           FROM entries e JOIN collections c ON c.id = e.collection_id
           LEFT JOIN entry_localizations own
             ON own.entry_id = e.id AND own.locale = ?${chunk.length + 1}
          WHERE c.api_id IN (${ph}) AND e.slug IS NOT NULL`,
      )
      .bind(...chunk, locale)
      .all<{
        id: string;
        collection: string;
        slug: string;
        title: unknown;
      }>()
      .then((r) => r.results ?? []),
  );
  const key = (collection: string, slug: string) =>
    `${collection}\u0000${slug.toLowerCase()}`;
  const byKey = new Map(found.map((e) => [key(e.collection, e.slug), e.id]));
  const wanted = new Set(
    rows
      .filter((r) => r.collection && r.entry)
      .map((r) => key(r.collection, r.entry)),
  );
  const matched = found.filter((e) => wanted.has(key(e.collection, e.slug)));
  return {
    entityType: "entry",
    ids: matched.map((e) => e.id),
    // The entry's own title or name when it has one, else its slug.
    titles: new Map(
      matched.map((e) => [
        e.id,
        typeof e.title === "string" && e.title ? e.title : e.slug,
      ]),
    ),
    ref: (r) => (r.collection || r.entry ? `${r.collection}/${r.entry}` : ""),
    match: (r) => {
      if (!r.collection || !r.entry) return { error: "no_key" };
      const id = byKey.get(key(r.collection, r.entry));
      return id ? { id } : { error: "entry_not_found" };
    },
  };
}

export async function planSpecImport(
  d1: D1Database,
  service: AttributeService,
  rows: SpecCsvRow[],
  locale = "en",
  target: SpecImportTarget = "product",
): Promise<SpecImportPlan> {
  const [matcher, defs, families, labels] = await Promise.all([
    target === "entry"
      ? entryMatcher(d1, rows, locale)
      : productMatcher(d1, rows, locale),
    service.listAttributes(),
    service.listFamilies(),
    service.attributeLabels(locale),
  ]);
  const { entityType } = matcher;
  const defByKey = new Map(defs.map((a) => [a.key, a]));
  const defById = new Map(defs.map((a) => [a.id, a]));
  const familyKeys = new Set(families.map((f) => f.key));

  const productIds = matcher.ids;
  const [stored, ownFamilies] = await Promise.all([
    chunked(productIds, (chunk, ph) =>
      d1
        .prepare(
          `SELECT entity_id AS entityId, attribute_id AS attributeId, locale, qualifier,
                  value_number_min AS valueNumberMin, value_number_max AS valueNumberMax,
                  value_unit AS valueUnit, value_text AS valueText,
                  value_json AS valueJson, value_bool AS valueBool
             FROM attribute_values
            WHERE entity_type = ?${chunk.length + 1} AND entity_id IN (${ph})`,
        )
        .bind(...chunk, entityType)
        .all<StoredValue & { entityId: string; attributeId: string }>()
        .then((r) => r.results ?? []),
    ),
    chunked(productIds, (chunk, ph) =>
      d1
        .prepare(
          `SELECT ef.entity_id AS entityId, f.key AS familyKey
             FROM entity_families ef JOIN attribute_families f ON f.id = ef.family_id
            WHERE ef.entity_type = ?${chunk.length + 1} AND ef.entity_id IN (${ph})`,
        )
        .bind(...chunk, entityType)
        .all<{ entityId: string; familyKey: string }>()
        .then((r) => r.results ?? []),
    ),
  ]);
  const titleById = matcher.titles;
  const familyById = new Map(ownFamilies.map((f) => [f.entityId, f.familyKey]));
  const storedKey = (pid: string, attrKey: string, loc: string, q: string) =>
    `${pid}\u0000${attrKey}\u0000${loc}\u0000${q}`;
  const storedMap = new Map<string, StoredValue>();
  for (const v of stored) {
    const attr = defById.get(v.attributeId);
    if (attr) {
      storedMap.set(storedKey(v.entityId, attr.key, v.locale, v.qualifier), v);
    }
  }

  const seen = new Set<string>();
  /** Family the plan has already set per product, so it is counted once. */
  const plannedFamily = new Map<string, string>();
  const out: SpecPlanRow[] = [];

  for (const r of rows) {
    const base: SpecPlanRow = {
      line: r.line,
      ref: matcher.ref(r),
      productTitle: null,
      kind: "error",
      attribute: r.attribute || null,
      attributeLabel: null,
      qualifier: r.qualifier || null,
      locale: r.locale || null,
      from: null,
      to: null,
      family: null,
      error: null,
      message: null,
    };
    const fail = (error: SpecRowError, message: string | null = null) =>
      out.push({ ...base, error, message });

    const matched = matcher.match(r);
    if ("error" in matched) {
      fail(matched.error);
      continue;
    }
    const productId = matched.id;
    base.productId = productId;
    base.productTitle = titleById.get(productId) ?? null;

    if (r.family) {
      if (!familyKeys.has(r.family)) {
        fail("unknown_family");
        continue;
      }
      const current = plannedFamily.get(productId) ?? familyById.get(productId);
      if (current !== r.family) {
        base.family = { from: current ?? null, to: r.family };
        plannedFamily.set(productId, r.family);
      }
    }

    if (!r.attribute) {
      // A family-only row.
      out.push({ ...base, kind: base.family ? "update" : "unchanged" });
      continue;
    }
    const attr = defByKey.get(r.attribute);
    if (!attr) {
      fail("unknown_attribute");
      continue;
    }
    base.attributeLabel = labels.get(attr.key) ?? attr.key;
    const loc = attr.dataType === "text" && r.locale ? r.locale : null;
    const dupKey = storedKey(
      productId,
      attr.key,
      loc ?? NON_LOCALIZED_SENTINEL,
      r.qualifier || UNQUALIFIED_SENTINEL,
    );
    const existing = storedMap.get(dupKey);
    base.from = existing ? storedDisplay(attr, existing) : null;
    if (seen.has(dupKey)) {
      fail("duplicate");
      continue;
    }
    seen.add(dupKey);

    if (!r.value) {
      // Blank keeps what is stored.
      out.push({ ...base, kind: base.family ? "update" : "unchanged" });
      continue;
    }
    let input: RawValueInput;
    let normalized;
    try {
      input = inputForRow(attr, r);
      normalized = service.normalizeValue(attr, input);
    } catch (err) {
      fail("bad_value", err instanceof Error ? err.message : String(err));
      continue;
    }
    base.to = inputDisplay(input);
    const changed = !existing || !sameStored(existing, normalized);
    out.push({
      ...base,
      input: changed ? input : undefined,
      kind: !existing
        ? "create"
        : changed || base.family
          ? "update"
          : "unchanged",
    });
  }

  const counts = { create: 0, update: 0, unchanged: 0, error: 0 };
  for (const row of out) counts[row.kind] += 1;
  return {
    entityType,
    rows: out,
    counts,
    familyChanges: out.filter((r) => r.family !== null).length,
  };
}

/** The plan without the internals apply needs; what the page renders. */
export function publicSpecPlan(plan: SpecImportPlan) {
  return {
    ...plan,
    rows: plan.rows.map(({ productId: _p, input: _i, ...rest }) => rest),
  };
}

// ─── Apply ──────────────────────────────────────────────────

export type SpecApplyResult = {
  values: number;
  families: number;
  products: number;
  failed: Array<{ line: number; ref: string; message: string }>;
};

export async function applySpecImport(
  d1: D1Database,
  service: AttributeService,
  plan: SpecImportPlan,
  userId: string,
): Promise<SpecApplyResult> {
  const result: SpecApplyResult = {
    values: 0,
    families: 0,
    products: 0,
    failed: [],
  };
  const touched = new Map<string, { values: number; family: string | null }>();
  const note = (pid: string) => {
    const t = touched.get(pid) ?? { values: 0, family: null };
    touched.set(pid, t);
    return t;
  };

  for (const row of plan.rows) {
    if (!row.family || !row.productId) continue;
    try {
      await service.assignFamily(plan.entityType, row.productId, row.family.to);
      note(row.productId).family = row.family.to;
      result.families += 1;
    } catch (err) {
      result.failed.push({
        line: row.line,
        ref: row.ref,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const writes = plan.rows.filter(
    (r) => r.input && r.productId && r.attribute && !r.error,
  );
  try {
    result.values = await service.setValuesBatch(
      writes.map((r) => ({
        entityType: plan.entityType,
        entityId: r.productId!,
        attributeKey: r.attribute!,
        input: r.input!,
        qualifier: r.qualifier ?? undefined,
      })),
    );
    for (const r of writes) note(r.productId!).values += 1;
  } catch (err) {
    // Validated in the plan, so this is the database refusing: report it
    // against the first row rather than pretending some rows landed.
    result.failed.push({
      line: writes[0]?.line ?? 0,
      ref: writes[0]?.ref ?? "",
      message: err instanceof Error ? err.message : String(err),
    });
  }

  // Same audit actions the spec panels write.
  const action =
    plan.entityType === "entry" ? "entry.update" : "product.updated";
  for (const [productId, t] of touched) {
    await logAudit(d1, userId, action, productId, {
      change: "specs",
      via: "csv_import",
      values: t.values,
      ...(t.family ? { specFamily: t.family } : {}),
    });
  }
  result.products = touched.size;
  return result;
}

// ─── Export ─────────────────────────────────────────────────

/**
 * Every spec value on shop products, in the import's own columns, so an
 * export edited in a spreadsheet imports back unchanged. The SKU is the
 * product's first variant's; the slug is what matches.
 */
export async function exportSpecValuesCsv(
  d1: D1Database,
  service: AttributeService,
): Promise<string> {
  const defs = new Map((await service.listAttributes()).map((a) => [a.id, a]));
  const rows = await d1
    .prepare(
      `SELECT p.slug AS slug,
              (SELECT v.sku FROM shop_product_variants v WHERE v.product_id = p.id
                ORDER BY v.position, v.id LIMIT 1) AS sku,
              (SELECT f.key FROM entity_families ef JOIN attribute_families f ON f.id = ef.family_id
                WHERE ef.entity_type = 'shop_product' AND ef.entity_id = p.id) AS family,
              av.attribute_id AS attributeId, av.locale, av.qualifier,
              av.value_number_min AS valueNumberMin, av.value_number_max AS valueNumberMax,
              av.value_unit AS valueUnit, av.value_text AS valueText,
              av.value_json AS valueJson, av.value_bool AS valueBool
         FROM attribute_values av
         JOIN shop_products p ON p.id = av.entity_id
        WHERE av.entity_type = 'shop_product'
        ORDER BY p.slug, av.attribute_id, av.qualifier, av.locale`,
    )
    .all<
      StoredValue & {
        slug: string;
        sku: string | null;
        family: string | null;
        attributeId: string;
      }
    >();
  const lines = (rows.results ?? []).flatMap((r) => {
    const attr = defs.get(r.attributeId);
    if (!attr) return [];
    return [[r.sku ?? "", r.slug, r.family ?? "", ...valueCells(attr, r)]];
  });
  return toCsv([...SPEC_CSV_HEADER], lines);
}

/**
 * The attribute, value, max, unit, qualifier and locale cells of one
 * stored value, exactly as the import reads them back.
 */
function valueCells(
  attr: AttributeDefinition,
  r: StoredValue,
): (string | number)[] {
  const qualifier = r.qualifier === UNQUALIFIED_SENTINEL ? "" : r.qualifier;
  const loc = r.locale === NON_LOCALIZED_SENTINEL ? "" : r.locale;
  let value = storedDisplay(attr, r);
  let max = "";
  let unit = "";
  if (attr.dataType === "measurement" || attr.dataType === "number") {
    // Split back into the value / max / unit columns.
    unit = attr.dataType === "measurement" ? (r.valueUnit ?? "") : "";
    const bare = unit ? value.slice(0, -(unit.length + 1)) : value;
    const [lo, hi] = bare.split("–");
    value = lo;
    max = hi ?? "";
  }
  // Numbers as numbers, so the CSV writer doesn't quote-guard "-5".
  const asNum = (v: string) =>
    v !== "" && Number.isFinite(Number(v)) ? Number(v) : v;
  return [
    attr.key,
    attr.dataType === "number" || attr.dataType === "measurement"
      ? asNum(value)
      : value,
    asNum(max),
    unit,
    qualifier,
    loc,
  ];
}

/**
 * #386: every spec value on registry entries, in the entry import's
 * columns (`collection,entry,...`). Entries without a slug can't be
 * imported back, so they are left out.
 */
export async function exportEntrySpecValuesCsv(
  d1: D1Database,
  service: AttributeService,
): Promise<string> {
  const defs = new Map((await service.listAttributes()).map((a) => [a.id, a]));
  const rows = await d1
    .prepare(
      `SELECT c.api_id AS collection, e.slug AS slug,
              (SELECT f.key FROM entity_families ef JOIN attribute_families f ON f.id = ef.family_id
                WHERE ef.entity_type = 'entry' AND ef.entity_id = e.id) AS family,
              av.attribute_id AS attributeId, av.locale, av.qualifier,
              av.value_number_min AS valueNumberMin, av.value_number_max AS valueNumberMax,
              av.value_unit AS valueUnit, av.value_text AS valueText,
              av.value_json AS valueJson, av.value_bool AS valueBool
         FROM attribute_values av
         JOIN entries e ON e.id = av.entity_id
         JOIN collections c ON c.id = e.collection_id
        WHERE av.entity_type = 'entry' AND e.slug IS NOT NULL
        ORDER BY c.api_id, e.slug, av.attribute_id, av.qualifier, av.locale`,
    )
    .all<
      StoredValue & {
        collection: string;
        slug: string;
        family: string | null;
        attributeId: string;
      }
    >();
  const lines = (rows.results ?? []).flatMap((r) => {
    const attr = defs.get(r.attributeId);
    if (!attr) return [];
    return [[r.collection, r.slug, r.family ?? "", ...valueCells(attr, r)]];
  });
  return toCsv([...ENTRY_SPEC_CSV_HEADER], lines);
}
