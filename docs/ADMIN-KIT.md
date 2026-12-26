# Admin kit

One set of building blocks for every admin screen, so a page never picks its own text size, field height or card padding.

- Components: `src/lib/components/admin/kit/` (import from `$lib/components/admin/kit`).
- Tokens: the "Admin kit tokens" block at the end of `src/app.css`.
- Catalogue: `/admin/kit`. It shows every component and state with Thai or English sample text, at desktop width or in a 375×812 phone frame. Super admins can open it in production; anyone signed in can open it under `vite dev`. Everyone else gets a 404.
- Guard: `src/lib/components/admin/kit/kit-guard.node.test.ts`.
- Measure: `node scripts/admin-design-audit.mjs --base <url> --shots [--annotate]` records the computed type and control sizes per role on 34 screens at 375 and 1440 px.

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

| Token                    | Value              | Use                                  |
| ------------------------ | ------------------ | ------------------------------------ |
| `--admin-space-field`    | 6px                | label → control → help (`FormField`) |
| `gap-2`                  | 8px                | rows inside a group                  |
| `--admin-space-stack`    | 16px               | fields in a form, blocks in a card   |
| `--admin-space-card`     | 16px, 20px from md | card padding                         |
| `--admin-space-section`  | 16px, 20px from md | gap between cards                    |
| `--admin-control-h`      | 44px, 36px from md | text field, select                   |
| `--admin-row-h`          | 44px, 36px from md | switch row, checkbox row, list row   |
| `--admin-radius-control` | 8px                | fields, buttons                      |
| `--admin-radius-card`    | 12px               | cards, stat cards                    |

Use the tokens as arbitrary values, for example `gap-[var(--admin-space-stack)]`, or let `Stack` pick them.

### Why fields are 44px (and not 40px inside a 44px area)

A button can draw a smaller shape inside a larger hit area, and the top-bar search does exactly that: a 36px pill inside a 44px button. A text field cannot. A tap on the margin beside a 40px field does not focus it. Fields therefore stay 44px tall on phones and are made lighter instead:

- no shadow;
- a hairline border;
- 12px side padding;
- a label at body size, so the field does not look tall next to a 12px label.

From md (768px) up, fields are 36px. Every control now switches at md. Before, `Input` and `Select` switched at sm (640px) and `Button` at md, so fields and buttons had different heights between 640 and 768px.

## Components

| Kit name                                           | File                                         | Notes                                                                                                                                                 |
| -------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Page`                                             | `Page.svelte`                                | Title, description, back link, badges, one primary action and up to three secondary actions. Extra actions fold into a menu; all of them do below sm. |
| `Card`                                             | `Card.svelte`                                | `title`, `description`, `titleMeta` (a badge), `action` (a `LinkAction`), `footer`, `tone="critical"`, `flush`                                        |
| `Section`                                          | `CardSection.svelte`                         | A divided section inside a card, with an optional title and description. Never nest a card in a card.                                                 |
| `Stack` / `Inline`                                 | `kit/`                                       | Vertical rhythm from the tokens; a wrapping row                                                                                                       |
| `Toolbar`                                          | `kit/Toolbar.svelte`                         | Search or filter on the start side, actions on the end side. The two stack on phones.                                                                 |
| `FormField`                                        | `Field.svelte`                               | Label, control snippet, help, error, `required` (`*`), `optional` ("(optional)")                                                                      |
| `TextInput`                                        | `kit/TextInput.svelte`                       | `width`: `full`, `medium` (20rem) or `short` (10rem, for numbers and money). Optional `prefix`/`suffix` unit.                                         |
| `Textarea`, `Select`                               | `kit/Textarea.svelte`, `Select.svelte`       | Same frame as `TextInput`. `Select` takes `width` too.                                                                                                |
| `SwitchRow` / `CheckboxRow`                        | `kit/SwitchRow.svelte`, `CheckboxRow.svelte` | The whole row is the tap target. The label is the same size as a field label.                                                                         |
| `SaveBar`                                          | `SaveBar.svelte`                             | **One per form.** Sticky at the bottom while the form has unsaved changes. A card never gets its own save button.                                     |
| `DataTable` / `IndexTable` / `TableToolbar`        | existing                                     | Header `type-help` 500 subdued; cells `type-body`                                                                                                     |
| `List` / `ListRow`                                 | `kit/`                                       | A divided list in a `Card flush`: title `type-label`, meta `type-help`, a trailing amount or badge. With `href`, the whole row is the link.           |
| `DescriptionList`                                  | `kit/DescriptionList.svelte`                 | Term/value pairs for detail pages, `stacked` or `columns`                                                                                             |
| `Badge`                                            | `StatusBadge.svelte`                         | `type-caption` 500, six tones, optional progress dot                                                                                                  |
| `StatCard`                                         | `MetricTile.svelte`                          | Label `type-help`, figure `type-display`                                                                                                              |
| `EmptyState`, `Banner`, `LinkAction`, `ActionMenu` |                                              | `LinkAction` is the tertiary "View all"/"Edit" link, with a 44px hit area on phones                                                                   |

The shared shadcn `ui/label`, `ui/input` and `ui/button` also serve the storefront, so they keep their own classes. Inside the admin, unlayered rules in `app.css` point them at the label, control and body tokens. A screen that has not been migrated yet still gets consistent labels, field text and button text.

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
