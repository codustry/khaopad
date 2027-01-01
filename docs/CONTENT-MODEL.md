# Content Model

> **Status: draft** — the shape of content, the slug rules, and why the EN localization is special.

## The three moving parts

```
Article (shared across locales)
├── id (nanoid), slug (English ASCII, unique), status, coverMediaId, categoryId, authorId, publishedAt, createdAt, updatedAt
├── tags (many-to-many via article_tags)
└── localizations
    ├── en { title, excerpt, body (markdown), seoTitle?, seoDescription? }   ← required
    └── th { title, excerpt, body (markdown), seoTitle?, seoDescription? }   ← optional
```

- The **article** row holds what's common: the slug, the publish state, the relations.
- The **localization** row holds what differs per language: title and body.
- Media lives in its own table; articles point to a cover via `coverMediaId`. In-body images are markdown image tags referencing `/api/media/<id>`.

Categories and tags follow the same split: one row + per-locale localizations.

## Slug rules (the important bit)

> Slugs are **always English ASCII**, **shared across every locale**, and **auto-derived from the English title**.

Pattern: `^[a-z0-9]+(?:-[a-z0-9]+)*$` — lowercase, digits, hyphens, no leading/trailing hyphen.

This is enforced at three points:

1. **On create** — `D1ContentProvider.createArticle` requires `localizations.en.title`, runs it through `generateSlugFromTitle()` (NFKD-strip then collapse). Non-English titles produce an empty string → throws.
2. **On update** — if the admin renames the slug, it's re-normalized through `slugify()` before storing.
3. **At the type level** — `ArticleCreateInput.localizations` is typed as `{ en: LocalizedContent } & Partial<Record<Locale, LocalizedContent>>`, so TypeScript refuses a TH-only creation.

### Why shared, not per-locale?

The alternative — `/en/blog/hello-world` and `/th/blog/สวัสดี` — was considered and rejected:

- **SEO overlap.** Sharing a slug makes cross-locale `hreflang` trivial. The same article under different slugs in each language fragments link equity.
- **Editorial simplicity.** Writers translate the body; they don't re-slug. One slug, one URL shape, forever.
- **Thai doesn't transliterate cleanly.** There's no lossless romanization of Thai. Any auto-slug from a Thai title would be wrong. Demanding an English slug means the author is conscious about URL hygiene.
- **Per-locale URLs are the 5% case.** When someone really needs it (e.g. a fully localized campaign), they can add a redirect in `wrangler.toml` or a route alias. We don't bake it into the model.

### What happens with Thai-only authors?

They still have to enter an English slug (or English title). The editor UI will reflect this — an empty slug error with a message pointing at the English title field. This is a deliberate friction: the URL is a permanent artifact; burning five seconds to name it in English is worth it.

## The localization type

```ts
// src/lib/server/content/types.ts
export interface LocalizedContent {
  title: string;
  excerpt: string;
  body: string; // markdown
  seoTitle?: string;
  seoDescription?: string;
}

export interface ArticleRecord {
  // ... other fields
  localizations: Partial<Record<Locale, LocalizedContent>>;
}

export interface ArticleCreateInput {
  slug?: string; // optional — derived from en.title if omitted
  localizations: { en: LocalizedContent } & Partial<
    Record<Locale, LocalizedContent>
  >;
  // ...
}
```

Note that `ArticleRecord.localizations` is `Partial<...>` (a DB read might come back with only EN), while `ArticleCreateInput.localizations` enforces EN exists. This is the TypeScript equivalent of "permissive on reads, strict on writes."

## How the public blog resolves a locale

On `www.*/[locale]/blog/[slug]`:

```ts
// +page.server.ts
const article = await locals.content.getArticleBySlug(params.slug);
const localization = article.localizations[locale] ?? article.localizations.en;
if (!localization) throw error(404);
```

**English is the canonical fallback.** If a reader visits `/th/blog/hello-world` and no Thai localization exists, we serve the English body rather than 404. The page still returns the Thai locale in `<html lang>` so Paraglide UI chrome stays in Thai; only the article body is in English. This is deliberate: an article without a translation still has SEO value and is better than a missing page.

## D1 schema (key tables)

```
users (id, name, email, email_verified, role, created_at, updated_at)
articles (id, slug UNIQUE, cover_media_id?, category_id?, author_id, status, published_at?, created_at, updated_at)
article_localizations (id, article_id, locale, title, excerpt?, body, seo_title?, seo_description?)
article_tags (article_id, tag_id)  — composite PK
categories (id, slug UNIQUE, created_at)
category_localizations (id, category_id, locale, name, description?)
tags (id, slug UNIQUE, created_at)
tag_localizations (id, tag_id, locale, name)
media (id, filename, original_name, mime_type, size, width?, height?, uploaded_by, created_at)
site_settings (key PK, value, updated_at)
audit_log (id, user_id?, action, entity_type, entity_id, metadata?, created_at)
```

All IDs are `nanoid()`. All timestamps are ISO-8601 strings (SQLite has no real datetime type and storing strings lets us reason about them the same way in Drizzle and in seed SQL).

The canonical migration is `drizzle/0000_nice_thor.sql`, generated from `src/lib/server/content/schema.ts`. Schema changes: edit the schema, then `pnpm db:generate` to produce the next migration.

How the migration folder works:

- `drizzle.config.ts` points drizzle-kit at `schema.ts` only. drizzle-kit diffs it against the **newest** snapshot in `drizzle/meta/` and numbers the new file `last journal idx + 1`.
- Many migrations are hand-written: FTS5 tables and triggers, data fixes, and every plugin table (plugin schema files are not in `drizzle.config.ts`). They need a `_journal.json` entry whose `idx` equals the file prefix, and no snapshot.
- A hand-written migration that **also** changes a `schema.ts` table must update the snapshot too. Edit `schema.ts`, run `pnpm db:generate --name <desc>` (writes the SQL file, the journal entry and a snapshot of the new schema), then replace the generated SQL with the hand-written version. Do not use `--custom` for this: it copies the previous snapshot unchanged, so the snapshot test below keeps failing. drizzle-kit stamps the journal `when` with the current time; matching the neighbouring entries keeps the journal tidy but is not required.
- `src/lib/server/content/drizzle-snapshot.node.test.ts` fails when `schema.ts` and the newest snapshot disagree, or when a journal `idx` does not match its file prefix.

## The ContentProvider interface

Every route uses `locals.content` (type: `ContentProvider`) — never Drizzle, never D1 directly. The full interface:

```ts
interface ContentProvider {
  // Articles
  getArticle(id): Promise<ArticleRecord | null>;
  getArticleBySlug(slug): Promise<ArticleRecord | null>;
  listArticles(filter?): Promise<PaginatedResult<ArticleRecord>>;
  createArticle(data): Promise<ArticleRecord>;
  updateArticle(id, data): Promise<ArticleRecord>;
  deleteArticle(id): Promise<void>;

  // Categories, Tags (same pattern)
  // Site settings
  getSettings(): Promise<SiteSettings>;
  updateSettings(data): Promise<SiteSettings>;
}
```

One shipped implementation:

- **`D1ContentProvider`** — Drizzle over D1. Wired directly by `createContentProvider` in `src/lib/server/content/index.ts`.

### Why abstract at all if there's only one provider?

The interface is cheap to maintain (one extra method call per query) and earns its keep in two places:

1. **Testing.** An in-memory `ContentProvider` lets unit tests bypass Miniflare entirely.
2. **Future flexibility.** If a real demand for an alternate backend appears, the seam is already there — call sites won't need to change.

What we explicitly do **not** do: ship a second active backend. An earlier draft of this project envisioned a GitHub-backed provider as a "Mode B" alongside D1; it was removed because it doubled the bug surface, broke down at media (R2 isn't versioned), and confused the product pitch. See [the v1.1 release notes](./MILESTONES.md) for the rationale.

## Registry collections: inverse relations (`inverseOf`)

A user-defined `relation` field can name its back-edge with
`config.inverseOf`. The target collection can then populate that name
without declaring a field of its own:

```ts
// product_line.brand → brand, inverseOf "product_lines"
await registry.find("brand", {
  onlyPublished: true,
  populate: { product_lines: { populate: { variants: true } } },
});
```

- **Always a list**, even when the owning field is `cardinality: "one"`
  (a brand has many product lines).
- **Ordered** by the edge `position`, then the source entry's
  `createdAt`, then its id — deterministic, but for a `one` field every
  edge has position 0, so in practice creation order. There is no
  per-populate `sort`.
- **Same options as forward populate**: nested `populate`, `fields`,
  inherited `locale`, and `onlyPublished` (draft/embargoed sources are
  dropped). Two queries per level regardless of parent count, chunked for
  D1's 100-bound-parameter limit.
- **Opt-in by name**: not expanded by `populate=*`.
- **Name clashes**: `addField` rejects an `inverseOf` that is not a legal
  apiId, is `localizations`, collides with a field on the target, or is
  already declared by another field on that target — and rejects a new
  field that would take an existing inverse name. If such rows exist
  anyway, a field the target owns wins, then the first declaring
  collection/field by apiId.
- **Caching**: `findCached` records the owning collection as touched, so
  writing a product line invalidates cached brand queries that populated
  `product_lines`.

## Structured specs: attributes, the registry, and domain tables

Three places can hold product-like data. Pick by what the data must do.

| Store                                 | Holds                                                                 | Use when                                                                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registry fields (`entries.data_json`) | Free-form document fields per content type                            | Text, media, relations: anything you edit and render but never filter or compare numerically                                                                     |
| Spec attributes (`attribute_values`)  | Typed values: numbers, measurements with units, options, yes/no, text | Datasheets, compare tables, faceted filters. Measurements are stored in the family's standard unit, so "0.1 mbar" and "10 Pa" sort and filter as the same number |
| Domain tables (your own migration)    | Data with its own lifecycle, foreign keys or heavy joins              | Orders, stock, anything another table references by FK                                                                                                           |

**Key and value rows** (`keyvalue` registry field, #386) sit between the first two rows: an ordered list of `{ "key": "...", "value": "..." }` pairs, stored as a JSON array in the entry document. Use it for a plain spec table that is only shown, never filtered or compared. Both sides are trimmed text; blank rows are dropped; a value needs a key; at most 200 rows. Mark the field localized when the table differs per language. It cannot be promoted to an indexed column. When a number must sort or filter, use spec attributes instead.

### Spec attributes

- An **attribute** (`/admin/specs`) has a machine key (`ultimate_pressure`), a data type and, for a measurement, a measure family (`pressure`, stored in Pa).
- A **family** is the attribute set of one product type (`vacuum_pump`, `blower`), in datasheet order. Reorder with the up/down buttons on `/admin/specs`.
- A **content type declares a family** (`collections.attribute_family_key`, set on `/admin/content/<type>`). Every entry of that type lists the family's attributes in its Specifications section, empty and required ones included.
- An **entry can override** the family (`entity_families`, written by `AttributeService.assignFamily`). Choosing the first option ("content type default") removes the override.
- Values for attributes outside the effective family stay on the entry and are listed under "Outside this family". Nothing is hidden.
- **Qualifiers, not keys.** A 50 Hz and a 60 Hz speed are one attribute `nominal_speed` with two values qualified `50hz` and `60hz`. A key like `nominal_speed_50_60_hz` cannot line up with its siblings in a compare table; `/admin/specs` shows a hint on such keys and offers **Rename**.
- **Rename** changes only the key. Values and family membership reference the attribute id, so nothing moves. API consumers that read by the old key must be updated.
- **Delete** is refused while a family declares the attribute, and while any value is stored for it. The refusal gives the count and links to the items, so the values can be removed first.
- `entity_type` is free text: `entry` for registry entries; `shop_product` and `shop_variant` are also served by the public specs API.
- Public read path: `GET /api/public/specs/<entityType>/<id>` (datasheet), `/compare`, `/facet/<key>`. They need an API key with `*:read` and read the database directly, so an edit shows on the next request (responses carry a 60-second cache header).
- **Shop products** have the same Specifications section on the product page (values stored as `shop_product`). They inherit the **store default family** (Specs › Shop products, kept in the `shop.specFamilyKey` site setting, no migration), and a product can pick its own. Specs are the store's own data: Tonbab does not sync them, so they stay editable on a synced product.
- **Bulk import** (Products › Import specs (CSV), `/admin/shop/products/import-specs`): one row per value, columns `sku,slug,family,attribute,value,max,unit,qualifier,locale`. A row matches a product by SKU (any variant) or slug. Preview is read-only; Import plans again and writes the values in batches. A blank value keeps the stored one; nothing is deleted. `Download current specs` (`/admin/shop/products/specs.csv`) gives a file in the same columns that imports back unchanged.
- **Bulk import for registry entries** (Specs › Import entry specs (CSV), `/admin/specs/import`, #386): the same rules and preview, with columns `collection,entry,family,attribute,value,max,unit,qualifier,locale`. `collection` is the content type's API id and `entry` the entry's slug; entries without a slug can't be matched. `/admin/specs/entries.csv` downloads the current values in those columns.
- **Family order on the API**: the datasheet lists rows in the entity's family order (attributes outside the family after it) and returns `familyKey`. `compare` uses the family order when every compared entity has the same family, and returns that `familyKey` (else `null` and definition order).
- **Variant specs** (#386): a shop variant follows its product. It uses the product's family, and for every (attribute, qualifier, locale) it leaves unset it shows the product's value. Set a value on a variant (Products › product › Variant specs › Edit specs) only when that variant differs; removing it goes back to the product's value. `GET /api/public/specs/shop_variant/<id>` and `compare` return the merged rows, each with `inherited: true` when it is the product's value, and every row now carries its `locale`. The storefront product page shows a Specifications table for the chosen variant and swaps it when the shopper picks another variant. Faceting (`/facet`) still matches a variant's own values only.

### Do not model the same thing twice

A registry collection and a hand-written table with the same subject drift apart: one gets edited, the other is what the site reads. Creating a collection whose apiId matches an existing table shows a warning. Keep one store as the source of truth:

- If the data needs an admin editor and nothing else references it by FK, use a registry collection and drop the table.
- If other tables join on it, keep the domain table and give it its own admin screen. Do not add a registry collection as a stand-in editor.

---

_Last touched: 2026-04-18 · Files: `src/lib/server/content/types.ts`, `src/lib/server/content/schema.ts`, `src/lib/server/content/providers/d1.ts`, `src/lib/utils.ts`, `drizzle/0000_nice_thor.sql`._
