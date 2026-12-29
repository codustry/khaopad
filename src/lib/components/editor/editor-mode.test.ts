import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { editorModeFor, initialEditorMode } from "./editor-mode";

describe("Markdown editor mode (#366)", () => {
  it("starts in Split on wide screens and Write on phones", () => {
    expect(initialEditorMode(true)).toBe("split");
    expect(initialEditorMode(false)).toBe("write");
  });

  it("never stays in Split on a narrow screen; other modes are kept", () => {
    expect(editorModeFor(false, "split")).toBe("write");
    expect(editorModeFor(false, "preview")).toBe("preview");
    expect(editorModeFor(true, "split")).toBe("split");
    expect(editorModeFor(true, "write")).toBe("write");
  });

  it("the editor uses the helper, hides Split below md and marks the active tab", () => {
    const src = readFileSync(
      new URL("./MarkdownEditor.svelte", import.meta.url),
      "utf8",
    );
    expect(src).toContain("initialEditorMode(");
    expect(src).toContain("editorModeFor(");
    expect(src).toMatch(/hidden md:inline-block[^"]*\{mode === 'split'/);
    expect(
      src.match(/aria-pressed=\{mode === '(write|split|preview)'\}/g),
    ).toHaveLength(3);
  });
});
