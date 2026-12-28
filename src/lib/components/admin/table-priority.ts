/**
 * Column priority for the admin tables (5.2, Tonbab's DataTable).
 *
 * Lower-priority columns give way first when a table is narrow, so admin
 * tables fit their card instead of scrolling sideways. Measured against
 * the table's own width (a container query on DataTable's wrapper, named
 * `table`), not the viewport: a collapsed sidebar or a narrow page column
 * counts too.
 *
 *   1  always shown (default): the name, the status, the money, row ⋯
 *   2  from a 42rem (672px) wide table
 *   3  from 56rem (896px)
 *   4  from 64rem (1024px)
 *   5  from 80rem (1280px): extras a merchant can live without, such as
 *      a vendor already shown under the title (#365). A 1440 screen's
 *      page column is 1136px, so these need a wider screen or a
 *      collapsed sidebar.
 *
 * On phones IndexTable shows a stacked list instead, driven by each
 * column's `mobile` setting; priority only affects the table.
 */
export type ColumnPriority = 1 | 2 | 3 | 4 | 5;

/** Minimum table width (px) at which a column of this priority shows. */
export const PRIORITY_MIN_WIDTH: Record<ColumnPriority, number> = {
  1: 0,
  2: 672,
  3: 896,
  4: 1024,
  5: 1280,
};

/**
 * Classes that hide a column below its priority's width. Literal strings
 * so Tailwind's scanner sees every one.
 */
export function priorityClass(priority: ColumnPriority | undefined): string {
  switch (priority) {
    case 2:
      return "hidden @2xl/table:table-cell";
    case 3:
      return "hidden @4xl/table:table-cell";
    case 4:
      return "hidden @5xl/table:table-cell";
    case 5:
      return "hidden @7xl/table:table-cell";
    default:
      return "";
  }
}

/** Is a column of `priority` shown in a table `width` px wide? */
export function isColumnShown(
  priority: ColumnPriority | undefined,
  width: number,
): boolean {
  return width >= PRIORITY_MIN_WIDTH[priority ?? 1];
}
