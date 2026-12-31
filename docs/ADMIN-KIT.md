# Admin kit

One set of building blocks for every admin screen, so a page never picks its own text size, field height or card padding.

- Components: `src/lib/components/admin/kit/` (import from `$lib/components/admin/kit`).
- Tokens: the "Admin kit tokens" block at the end of `src/app.css`.
- Catalogue: `/admin/kit`. It shows every component and state with Thai or English sample text, at desktop width or in a 375×812 phone frame. Super admins can open it in production; anyone signed in can open it under `vite dev`. Everyone else gets a 404.
- Guard: `src/lib/components/admin/kit/kit-guard.node.test.ts`.
- Measure: `node scripts/admin-design-audit.mjs --base <url> --shots [--annotate]` records the computed type and control sizes per role on 34 screens at 375 and 1440 px. `node scripts/admin-layout-audit.mjs --base <url> [--shots] [--check]` records page width, gutters, title offset, section gaps and horizontal overflow on every admin route at 375, 768, 1280, 1440 and 1920 px.
- Page layout guard: `src/lib/components/admin/page-layout.node.test.ts`.

## Page widths

Every admin page is a kit `Page` with an explicit width. The page never sets its own `max-w-*`, `mx-auto`, `container` or page padding.

| `width`   | Content column | Use                                                                      |
| --------- | -------------- | ------------------------------------------------------------------------ |
| `narrow`  | 672px          | Single forms, every settings screen, profile, detail sheets              |
| `default` | 1000px         | Editors and detail pages with a sidebar column (product, order, article) |
| `wide`    | 1400px         | Lists, tables, dashboards, reports                                       |

- The column is centred in the space beside the sidebar. Narrower viewports simply fill the space.
- Gutter: 16px on phones, 24px from md (768px). Top 16px (24px from md), bottom 32px. (5.2 took Tonbab's page proportions: there is no 32px step at lg any more.)
- Rhythm: page header → first card 20px (24px from md), card → card `--admin-space-section` (16px, 20px from md).
- Back navigation: one back arrow before the title (`backHref` + `backLabel`) for a depth of two, for example every settings screen back to Settings. Breadcrumbs (`breadcrumbs`) only from a depth of three. Both sit in the page header, so they are in the same place on every screen.
- Tokens: `--admin-page-narrow`, `--admin-page-default`, `--admin-page-wide`, `--admin-page-gutter`, `--admin-page-top`, `--admin-page-bottom`, `--admin-space-header` in `src/app.css`.
- `width="form"` and `width="full"` still compile (they mean `narrow` and `wide`) for pages outside this repo; the guard rejects them in `src/routes`.

- Tables fit their card from 1280px up; they never hide a column behind a sideways scroll. When a `default` page's main column (about 600px at 1280) is too narrow, stack secondary fields in one cell rather than widening the page: the product editor's variant table puts compare-at under price and barcode under SKU, and long SKUs truncate with the full value as a tooltip. Lists hide low-priority columns below the width they fit at (product type from 1440px).

CI runs `pnpm run guard:layout --viewports 375,1280,1440` against the built preview (after `guard:touch`, same fixture). It fails on horizontal overflow, on a table that scrolls sideways inside the page from 1280px up, on a page header that starts at a different offset from the others, and on two pages of the same width that differ in content width, gutter or header gap. Run all five viewports with screenshots by hand: `bash scripts/admin-touch-audit-setup.sh 4173 && pnpm preview --port 4173 & node scripts/admin-layout-audit.mjs --base http://127.0.0.1:4173 --shots`.

The guard fails when a `+page.svelte` root is not `<Page width="narrow|default|wide">` (or a page template that renders one), when a page composes `PageShell` / `PageHeader` itself, or when it hand-rolls a centred column. Exceptions go in `page-layout.allowlist.json`, a ratchet that only goes down. It is empty.

## Shell (5.2, from Tonbab)

- **Sidebar** (`Sidebar.svelte`): 256px, or a 56px icon rail. The panel button at the start of the top bar folds it (lg and up); the choice is saved per browser (`khaopad:cms:sidebar:collapsed`). Groups fold too, each remembered (`khaopad:cms:sidebar:groups`), and the group holding the current page always opens. The current item is a flat accent fill; the item you just clicked shows a spinner until its page arrives. In the rail an item's name is a tooltip. The account sits at the bottom with Settings above it; its menu starts with who and where (name, role, site).
- **Registry:** groups and items still come from `sidebar-nav.ts`, filtered by role and by plugin (the Shop group only exists with the shop plugin on). The ⌘K palette and the phone tab bar read the same registry.
- **Top bar:** 56px, 12px gutter (16px from sm). Phones: menu · search · account, as before. From md: the section around the page (`Shop / Products`) on the start side, and a compact 32px search with the ⌘K hint, view site, theme and language on the end side.
- **Phone tab bar** (`MobileTabBar.svelte`): unchanged. Its More drawer shows the whole tree open, plus Settings with every hub screen (`buildDrawerTree`), so every screen is two taps away (#367).
- **Phone search button** (#367): a 48px round button bottom-left, above the tab bar and the safe areas, opens the ⌘K palette. It lifts above a page's sticky primary bar and hides while a SaveBar shows (`data-admin-sticky-primary`, `data-admin-savebar`; rules in `app.css`).
- **Dark mode:** unchanged. Tonbab's light sidebar and 8px radius are the only palette changes, and they are light-mode only.

## Buttons and primitives

Admin code uses the kit `Button` (`kit/Button.svelte`, `import { Button, buttonVariants } from '$lib/components/admin/kit'`). `$lib/components/ui/button` stays as it was for the storefront, and the kit guard fails when an admin route or admin component imports it.

| Variant       | Use                                                         |
| ------------- | ----------------------------------------------------------- |
| `default`     | The one primary action on a screen                          |
| `outline`     | Secondary actions                                           |
| `secondary`   | A quiet filled action, for example in a toolbar             |
| `ghost`       | Icon buttons, toolbar toggles, menu triggers                |
| `destructive` | Delete, refund, revoke. Tinted (red text on a 10% red fill) |
| `link`        | An action that reads as a link inside text                  |

| Size                  | Mouse, md and up           | Touch screens |
| --------------------- | -------------------------- | ------------- |
| `xs`                  | 24px                       | 44px          |
| `sm`                  | 28px                       | 44px          |
| `default`             | 32px                       | 44px          |
| `lg`                  | 36px                       | 44px          |
| `icon-xs` … `icon-lg` | 24 / 28 / 32 / 36px square | 44px square   |

Focus is a 3px ring at half strength plus a ring-coloured border (all fields too). A button presses down 1px.

New primitives in `src/lib/components/ui/` (admin only): `input-group` (a unit, icon or small button inside the field frame; `TextInput prefix/suffix` uses it), `textarea`, `tabs` (`default` pill tabs to switch views, `line` tabs for sections of a screen) and `tooltip` (repeats the name of an icon-only control; never the only place information lives). `dialog`, `alert-dialog`, `sheet`, `dropdown-menu`, `popover` and `combobox` take Tonbab's surface: a hairline ring instead of a border, 8px (menus) or 12px (dialogs) radius. Menu rows are 44px on touch screens and 32px with a mouse. The field frame lives in `ui/field-frame.ts`.

## Type roles

Use these classes for all admin text. Each one sets font size, line height and weight together. Thai stacks vowels and tone marks above and below the line, so body text gets a line height of 1.6 on phones (15/24) and 1.57 on desktop (14/22). The old `text-sm` gave 1.43 (14/20), and `leading-none` on labels clipped the marks. Small text never goes below 1.5.

| Class             | Use                                                | Phone               | md and up |
| ----------------- | -------------------------------------------------- | ------------------- | --------- |
| `type-title`      | Page title (h1)                                    | 20/30, 600          | 24/32     |
| `type-heading`    | Card title                                         | 16/24, 600          | 16/24     |
| `type-subheading` | Section inside a card                              | 15/24, 600          | 14/22     |
| `type-label`      | Field label, switch/checkbox label, list row title | 15/24, 500          | 14/22     |
| `type-body`       | Running text, table cell, button                   | 15/24, 400          | 14/22     |
| `type-control`    | Text inside a field                                | 16/24               | 14/22     |
| `type-help`       | Help, card description, table header, meta line    | 13/20, 400          | 13/20     |
| `type-caption`    | Badge, counter, kbd                                | 12/18, 400          | 12/18     |
| `type-display`    | Stat figure                                        | 24/32, 600, tabular | 24/32     |

That is six sizes on a phone (12, 13, 15, 16, 20, 24) and five on desktop (12, 13, 14, 16, 24).

- Text in a field stays 16px on phones because iOS Safari zooms into any field with smaller text. It is the only role that is bigger than body text.
- Weight modifiers: `type-medium` and `type-strong`. They set a non-inheriting custom property, so the result does not depend on class order. A plain `font-medium` also works, because Tailwind emits it after the role classes.
- Colour classes: `ink-subdued` (help, meta), `ink-critical` (errors) and `ink-success`. Default text uses the foreground colour.

## Spacing, sizes, radii

| Token                    | Value                           | Use                                                                                   |
| ------------------------ | ------------------------------- | ------------------------------------------------------------------------------------- |
| `--admin-space-field`    | 6px                             | label → control → help (`FormField`)                                                  |
| `gap-2`                  | 8px                             | rows inside a group                                                                   |
| `--admin-space-stack`    | 16px                            | fields in a form, blocks in a card                                                    |
| `--admin-space-card`     | 16px, 20px from md              | card padding                                                                          |
| `--admin-space-section`  | 16px, 20px from md              | gap between cards                                                                     |
| `--admin-control-h`      | 44px; 32px from md with a mouse | text field, select                                                                    |
| `--admin-row-h`          | 44px, 36px from md              | switch row, checkbox row, list row                                                    |
| `--admin-radius-control` | 8px                             | fields, buttons (`--radius` is 8px too, so `rounded-lg` = 8px and `rounded-md` = 6px) |
| `--admin-radius-card`    | 12px                            | cards, stat cards                                                                     |

Use the tokens as arbitrary values, for example `gap-[var(--admin-space-stack)]`, or let `Stack` pick them.

### Why fields are 44px (and not 40px inside a 44px area)

A button can draw a smaller shape inside a larger hit area, and the top-bar search does exactly that: a 36px pill inside a 44px button. A text field cannot. A tap on the margin beside a 40px field does not focus it. Fields therefore stay 44px tall on phones and are made lighter instead:

- no shadow;
- a hairline border;
- 12px side padding;
- a label at body size, so the field does not look tall next to a 12px label.

From md (768px) up, with a mouse, fields and buttons are 32px (Tonbab's density; 36px before 5.2). A touch screen keeps 44px at every width, so an iPad in landscape is not given mouse-sized targets. The condition is the same everywhere: `md:pointer-fine:` in classes, `@media (min-width: 48rem) and (pointer: fine)` for the token.

## Components

| Kit name                                           | File                                         | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Page`                                             | `Page.svelte`                                | `width` (`narrow`, `default`, `wide`; see Page widths), title, description, back link, badges, one primary action and up to three secondary actions. Extra actions fold into a menu; all of them do below sm. Below sm the primary becomes a round icon button (its `icon`, `phoneIcon`, or "+" for a `/new` link) and record arrows hide.                                                                                                             |
| `Card`                                             | `Card.svelte`                                | `title`, `description`, `titleMeta` (a badge), `action` (a `LinkAction`), `footer`, `tone="critical"`, `flush`                                                                                                                                                                                                                                                                                                                                         |
| `Section`                                          | `CardSection.svelte`                         | A divided section inside a card, with an optional title and description. Never nest a card in a card.                                                                                                                                                                                                                                                                                                                                                  |
| `Button`                                           | `kit/Button.svelte`                          | Tonbab's variants and sizes; 44px on touch screens, 24 to 36px with a mouse (see Buttons and primitives).                                                                                                                                                                                                                                                                                                                                              |
| `Stack` / `Inline`                                 | `kit/`                                       | Vertical rhythm from the tokens; a wrapping row                                                                                                                                                                                                                                                                                                                                                                                                        |
| `Toolbar`                                          | `kit/Toolbar.svelte`                         | Search or filter on the start side, actions on the end side. The two stack on phones.                                                                                                                                                                                                                                                                                                                                                                  |
| `FormField`                                        | `Field.svelte`                               | Label, control snippet, help, error, `required` (`*`), `optional` ("(optional)")                                                                                                                                                                                                                                                                                                                                                                       |
| `TextInput`                                        | `kit/TextInput.svelte`                       | `width`: `full`, `medium` (20rem) or `short` (10rem, for numbers and money). Optional `prefix`/`suffix` unit.                                                                                                                                                                                                                                                                                                                                          |
| `Textarea`, `Select`                               | `kit/Textarea.svelte`, `Select.svelte`       | Same frame as `TextInput`. `Select` takes `width` too.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `SwitchRow` / `CheckboxRow`                        | `kit/SwitchRow.svelte`, `CheckboxRow.svelte` | The whole row is the tap target. The label is the same size as a field label.                                                                                                                                                                                                                                                                                                                                                                          |
| `SaveBar`                                          | `SaveBar.svelte`                             | **One per form.** Sticky at the bottom while the form has unsaved changes. A card never gets its own save button.                                                                                                                                                                                                                                                                                                                                      |
| `DataTable` / `IndexTable` / `TableToolbar`        | existing                                     | Header `type-help` 500 subdued; cells `type-body`. Column `priority` 1–4 hides columns as the table narrows, so it never scrolls sideways; row actions in one ⋯ menu                                                                                                                                                                                                                                                                                   |
| `List` / `ListRow`                                 | `kit/`                                       | A divided list in a `Card flush`: title `type-label`, meta `type-help`, a trailing amount or badge. With `href`, the whole row is the link.                                                                                                                                                                                                                                                                                                            |
| `DescriptionList`                                  | `kit/DescriptionList.svelte`                 | Term/value pairs for detail pages, `stacked` or `columns`                                                                                                                                                                                                                                                                                                                                                                                              |
| `Badge`                                            | `StatusBadge.svelte`                         | `type-caption` 500, six tones, optional progress dot                                                                                                                                                                                                                                                                                                                                                                                                   |
| `StatCard`                                         | `MetricTile.svelte`                          | Label `type-help`, figure `type-display`                                                                                                                                                                                                                                                                                                                                                                                                               |
| `EmptyState`, `Banner`, `LinkAction`, `ActionMenu` |                                              | `LinkAction` is the tertiary "View all"/"Edit" link, with a 44px hit area on phones                                                                                                                                                                                                                                                                                                                                                                    |
| `RichMarkdownEditor`                               | `editor/RichMarkdownEditor.svelte`           | Product descriptions (5.2). Rich text by default with a Markdown toggle; stores Markdown, so the storefront renderer is unchanged. Tiptap is loaded with `import()` on first use. Opening never rewrites the value; a value the rich editor cannot hold unchanged (raw HTML) opens in Markdown with a note. Paste from Word / Google Docs is cleaned; links allow relative, http(s), mailto and tel only. Other Markdown fields keep `MarkdownEditor`. |
| `LoadState`                                        | `LoadState.svelte`                           | The one loading / error / no-matches / empty treatment for lists. IndexTable uses it; other list screens wrap their list in it. An error shows a Retry, never "nothing yet".                                                                                                                                                                                                                                                                           |

The shared shadcn `ui/label`, `ui/input` and `ui/button` also serve the storefront, so they keep their own classes. Inside the admin, unlayered rules in `app.css` point `ui/label` and `ui/input` at the label and control tokens (and give `ui/input` the field frame and height). The admin does not use `ui/button` at all: it has the kit `Button`.

## Rules

1. Typography comes only from the `type-*` roles. In admin route files and in the kit, the guard fails on `text-xs` to `text-9xl`, `text-[13px]`, `leading-*` and any `-[NNpx]` arbitrary value.
2. One form, one `SaveBar`. Group related settings into one form, as Payments now does. The server action validates every section before it writes any.
3. Cards sit on the page ground and are never nested. Use `Section` inside a card.
4. All number fields on a screen use `width="short"`, so they line up.
5. A label, its field and its help are always 6px apart (`FormField`). Fields in a card are 16px apart.

## Migrating a screen

1. Replace hand-rolled headers, cards, fields and lists with kit components (see the catalogue).
2. Replace leftover text classes with roles. `text-sm` becomes `type-body`. `text-xs text-muted-foreground` becomes `type-help ink-subdued`. Badge-like `text-xs` becomes `type-caption`. Inputs use `type-control`.
3. Regenerate the allow-list. It is a ratchet: entries only go down.

   ```bash
   UPDATE_KIT_ALLOWLIST=1 npx vitest run src/lib/components/admin/kit/kit-guard.node.test.ts
   ```

4. Check the screen at 375px and 1440px in Thai: `node scripts/admin-design-audit.mjs --routes <name> --shots`.
5. Check the layout: `node scripts/admin-layout-audit.mjs --routes <name> --shots --check`. Route names are the path under `/admin` with `/` as `_`, for example `settings_secrets`.
