import { describe, expect, it } from "vitest";
import { errorMessage, loadStatus } from "./load-state";

describe("loadStatus", () => {
  it("puts an error before everything, even with rows", () => {
    expect(loadStatus({ count: 0, error: "boom" })).toBe("error");
    expect(loadStatus({ count: 3, error: true, loading: true })).toBe("error");
  });

  it("shows loading only while there is nothing to show yet", () => {
    expect(loadStatus({ count: 0, loading: true })).toBe("loading");
    expect(loadStatus({ count: 0, loading: true, filtered: true })).toBe(
      "loading",
    );
    expect(loadStatus({ count: 2, loading: true })).toBe("ready");
  });

  it("tells a filtered miss apart from a truly empty list", () => {
    expect(loadStatus({ count: 0, filtered: true })).toBe("filtered");
    expect(loadStatus({ count: 0 })).toBe("empty");
    expect(loadStatus({ count: 1, filtered: true })).toBe("ready");
  });

  it("treats falsy errors as no error", () => {
    expect(loadStatus({ count: 0, error: null })).toBe("empty");
    expect(loadStatus({ count: 0, error: "" })).toBe("empty");
    expect(loadStatus({ count: 0, error: false })).toBe("empty");
  });
});

describe("errorMessage", () => {
  it("uses a string or an Error's message, else null for the default", () => {
    expect(errorMessage("  D1 unavailable ")).toBe("D1 unavailable");
    expect(errorMessage(new Error("timeout"))).toBe("timeout");
    expect(errorMessage(true)).toBeNull();
    expect(errorMessage("")).toBeNull();
    expect(errorMessage(new Error(""))).toBeNull();
  });
});
