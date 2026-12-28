import { describe, expect, it } from "vitest";
import {
  PRIORITY_MIN_WIDTH,
  isColumnShown,
  priorityClass,
  type ColumnPriority,
} from "./table-priority";

describe("table column priority", () => {
  it("never hides priority 1 (or an unset priority)", () => {
    expect(priorityClass(1)).toBe("");
    expect(priorityClass(undefined)).toBe("");
    expect(isColumnShown(undefined, 300)).toBe(true);
    expect(isColumnShown(1, 0)).toBe(true);
  });

  it("hides lower priorities below their table width", () => {
    // The admin page column at common viewports (sidebar 256, gutter 24):
    // 1440 → 1136px, 1280 → 976px, 1024 → 720px, 768 → 720px, 640 → 608px.
    expect(isColumnShown(2, 608)).toBe(false);
    expect(isColumnShown(2, 720)).toBe(true);
    expect(isColumnShown(3, 720)).toBe(false);
    expect(isColumnShown(3, 976)).toBe(true);
    expect(isColumnShown(4, 976)).toBe(false);
    expect(isColumnShown(4, 1136)).toBe(true);
    expect(isColumnShown(5, 1136)).toBe(false);
    expect(isColumnShown(5, 1392)).toBe(true);
  });

  it("matches each class's container breakpoint to its width", () => {
    // Tailwind 4 container sizes: @2xl 42rem, @4xl 56rem, @5xl 64rem, @7xl 80rem.
    const rem: Record<string, number> = {
      "2xl": 42,
      "4xl": 56,
      "5xl": 64,
      "7xl": 80,
    };
    for (const p of [2, 3, 4, 5] as ColumnPriority[]) {
      const cls = priorityClass(p);
      expect(cls.startsWith("hidden ")).toBe(true);
      const size = /@(\w+)\/table:table-cell/.exec(cls)?.[1];
      expect(size).toBeDefined();
      expect(rem[size!] * 16).toBe(PRIORITY_MIN_WIDTH[p]);
    }
  });
});
