import { describe, expect, it } from "vitest";
import { isCreateHref, phonePrimaryKind } from "./page-actions";

const icon = () => null;

describe("phonePrimaryKind", () => {
  it("uses the action's own icon, phoneIcon first", () => {
    expect(phonePrimaryKind({ icon })).toBe("own");
    expect(phonePrimaryKind({ phoneIcon: icon })).toBe("own");
    expect(phonePrimaryKind({ icon, href: "/admin/articles/new" })).toBe("own");
  });

  it("draws a create link as +", () => {
    expect(phonePrimaryKind({ href: "/admin/articles/new" })).toBe("create");
    expect(phonePrimaryKind({ href: "/admin/shop/products/new/" })).toBe(
      "create",
    );
    expect(phonePrimaryKind({ href: "/admin/forms/new?from=x" })).toBe(
      "create",
    );
  });

  it("keeps text-only actions as text", () => {
    expect(phonePrimaryKind({})).toBeNull();
    expect(phonePrimaryKind({ href: "/admin/shop/orders" })).toBeNull();
    expect(phonePrimaryKind({ href: "/admin/news" })).toBeNull();
    expect(phonePrimaryKind(undefined)).toBeNull();
  });

  it("only treats a /new path segment as create", () => {
    expect(isCreateHref("/admin/renew")).toBe(false);
    expect(isCreateHref("/admin/pages/new")).toBe(true);
    expect(isCreateHref(null)).toBe(false);
  });
});
