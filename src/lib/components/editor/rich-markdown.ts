/**
 * The rich (WYSIWYG) editor's Markdown contract.
 *
 * Storage stays Markdown: the storefront renders descriptions with
 * `renderMarkdown` (marked + the allowlist sanitiser), and nothing about
 * that changes. The rich editor is Tiptap (ProseMirror) with the official
 * `@tiptap/markdown` extension: it parses the stored Markdown into a
 * document and serialises it back when the merchant edits.
 *
 * Two rules keep stored content safe:
 *
 *  1. **Only a real edit writes.** Opening a product in the rich editor
 *     never rewrites its Markdown; the value changes only when a
 *     transaction changes the document (see RichMarkdownPane).
 *  2. **Lossy content stays in Markdown.** Before the rich editor takes a
 *     value it checks `isRichSafe`: the round trip (parse → serialise) must
 *     render to the same HTML through `renderMarkdown`. Raw HTML, footnote
 *     syntax or anything else the editor can't represent fails the check,
 *     and the field opens in Markdown mode instead, with a note.
 *
 * Imported only by the lazily loaded pane and by tests: never part of the
 * product page's first chunk, never evaluated on the Worker.
 */
import { getSchema, type AnyExtension } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import { renderMarkdown } from "$lib/markdown";

/**
 * The document model: what Markdown (GFM) can say and the storefront
 * renders. Underline is left out (Markdown has no underline, so it would
 * be written as raw HTML); images are links to the media library, never
 * pasted base64.
 */
export function richExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      underline: false,
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: "https",
        // Same rule as the sanitiser: relative, http(s), mailto, tel.
        isAllowedUri: (url) => isAllowedHref(url),
      },
    }),
    Image.configure({ allowBase64: false, inline: false }),
    TableKit.configure({ table: { resizable: false } }),
  ];
}

/** Relative, http(s), mailto or tel; nothing that can run script. */
export function isAllowedHref(url: string): boolean {
  const u = url.trim();
  if (u === "") return false;
  if (/^(\/|#|\?|\.)/.test(u)) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(u)?.[1]?.toLowerCase();
  if (!scheme) return true; // "example.com/page" → treated as relative/https
  return ["http", "https", "mailto", "tel"].includes(scheme);
}

/** Extensions plus the Markdown bridge, for the live editor. */
export function editorExtensions(): AnyExtension[] {
  return [...richExtensions(), Markdown];
}

let headless: {
  manager: MarkdownManager;
  schema: ReturnType<typeof getSchema>;
} | null = null;

function bridge() {
  if (!headless) {
    const extensions = richExtensions();
    headless = {
      manager: new MarkdownManager({ extensions }),
      schema: getSchema(extensions),
    };
  }
  return headless;
}

/**
 * Markdown → editor document → Markdown, without a DOM. The document is
 * checked against the editor's schema on the way, exactly as the editor
 * would, so anything it can't hold is dropped here too.
 */
export function roundTripMarkdown(markdown: string): string {
  const { manager, schema } = bridge();
  const doc = PMNode.fromJSON(schema, manager.parse(markdown));
  return manager.serialize(doc.toJSON());
}

/** HTML as the storefront will show it, with insignificant whitespace folded. */
export function renderedForCompare(markdown: string): string {
  return renderMarkdown(markdown)
    .replace(/\s+/g, " ")
    .replace(/>\s+</g, "><")
    .trim();
}

/** Two Markdown strings look the same on the storefront. */
export function rendersSame(a: string, b: string): boolean {
  return renderedForCompare(a) === renderedForCompare(b);
}

/**
 * The rich editor can take this value without changing what the
 * storefront shows. False → keep the field in Markdown mode.
 */
export function isRichSafe(markdown: string): boolean {
  if (markdown.trim() === "") return true;
  try {
    return rendersSame(markdown, roundTripMarkdown(markdown));
  } catch {
    return false;
  }
}

/**
 * Paste from Word / Google Docs / web pages. ProseMirror already keeps
 * only what the schema knows (so styles, fonts and colours never get in);
 * this removes the leftovers it would turn into text or empty blocks:
 * Office conditional comments and XML islands, `<o:p>` paragraphs,
 * `<style>`/`<meta>`, and Google Docs' document-wide
 * `<b id="docs-internal-guid-…">` wrapper (it is not bold).
 */
export function cleanPastedHtml(html: string): string {
  return (
    html
      // Office conditional comments and any other comment.
      .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(style|xml|script|title)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/<(meta|link)\b[^>]*>/gi, "")
      // Word's namespaced tags: <o:p>, <w:…>, <v:…>.
      .replace(/<\/?(o|w|v|m|st1):[^>]*>/gi, "")
      // Google Docs wrapper: unwrap the bold-that-isn't.
      .replace(
        /<b\b[^>]*id="docs-internal-guid-[^"]*"[^>]*>([\s\S]*?)<\/b>/i,
        "$1",
      )
  );
}
