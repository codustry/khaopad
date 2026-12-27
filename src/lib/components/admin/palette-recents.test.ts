import { describe, expect, it } from "vitest";
import {
  RECENT_MAX,
  isRecentItem,
  pushRecent,
  readRecents,
  recentsKey,
  type RecentItem,
} from "./palette-recents";

const nav = (href: string): RecentItem => ({ kind: "nav", href, label: href });

describe("palette recents", () => {
  it("keys per site and per user, and not at all when signed out", () => {
    expect(recentsKey("shop.example", "u1")).toBe(
      "khaopad:palette-recent:v1:shop.example:u1",
    );
    expect(recentsKey("shop.example", "u2")).not.toBe(
      recentsKey("shop.example", "u1"),
    );
    expect(recentsKey("other.example", "u1")).not.toBe(
      recentsKey("shop.example", "u1"),
    );
    expect(recentsKey("shop.example", null)).toBeNull();
    expect(recentsKey("shop.example", "")).toBeNull();
  });

  it("puts the newest first, de-duplicates by href and caps the list", () => {
    let list: RecentItem[] = [];
    for (let i = 0; i < RECENT_MAX + 3; i++) {
      list = pushRecent(list, nav(`/admin/p${i}`));
    }
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0].href).toBe(`/admin/p${RECENT_MAX + 2}`);
    list = pushRecent(list, nav("/admin/p5"));
    expect(list[0].href).toBe("/admin/p5");
    expect(list.filter((r) => r.href === "/admin/p5")).toHaveLength(1);
    expect(list).toHaveLength(RECENT_MAX);
  });

  it("updates a record's label when it is opened again", () => {
    const list = pushRecent(
      [{ kind: "product", href: "/admin/shop/products/p1", label: "Old" }],
      { kind: "product", href: "/admin/shop/products/p1", label: "New" },
    );
    expect(list).toEqual([
      { kind: "product", href: "/admin/shop/products/p1", label: "New" },
    ]);
  });

  it("reads malformed storage as empty and drops bad entries", () => {
    expect(readRecents(null)).toEqual([]);
    expect(readRecents("")).toEqual([]);
    expect(readRecents("{not json")).toEqual([]);
    expect(readRecents('{"href":"/admin"}')).toEqual([]);
    const raw = JSON.stringify([
      {
        kind: "order",
        href: "/admin/shop/orders/o1",
        label: "#1001",
        detail: "a@b.co",
      },
      { kind: "nav", href: "https://evil.example", label: "x" },
      { kind: "nav", href: "//evil.example", label: "x" },
      { kind: "weird", href: "/admin/x", label: "x" },
      { kind: "nav", href: "/admin/articles", label: "" },
      { kind: "nav", href: "/admin/articles", label: "Articles", extra: 1 },
      { kind: "nav", href: "/admin/articles", label: "dupe" },
      "string",
      null,
    ]);
    expect(readRecents(raw)).toEqual([
      {
        kind: "order",
        href: "/admin/shop/orders/o1",
        label: "#1001",
        detail: "a@b.co",
      },
      { kind: "nav", href: "/admin/articles", label: "Articles" },
    ]);
  });

  it("caps what it reads", () => {
    const raw = JSON.stringify(
      Array.from({ length: 20 }, (_, i) => nav(`/admin/p${i}`)),
    );
    expect(readRecents(raw)).toHaveLength(RECENT_MAX);
    expect(readRecents(raw, 2)).toHaveLength(2);
  });

  it("validates items", () => {
    expect(isRecentItem(nav("/admin/media"))).toBe(true);
    expect(isRecentItem({ ...nav("/admin/media"), detail: 3 })).toBe(false);
    expect(isRecentItem(undefined)).toBe(false);
  });
});
