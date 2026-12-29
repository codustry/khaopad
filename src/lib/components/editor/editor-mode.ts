/**
 * Which pane the Markdown editor shows (#366).
 *
 * Split (write beside preview) needs two columns, so it exists from the
 * `md` breakpoint only. A phone used to start in Split anyway: the Split
 * tab was hidden, so neither visible tab looked selected, and the editor
 * showed the write pane under a toggle that named nothing. Phones now
 * start in Write, and a window that narrows while in Split drops to
 * Write the same way.
 */
export type EditorMode = "write" | "split" | "preview";

/** Same width as Tailwind's `md`, where the Split tab appears. */
export const SPLIT_MIN_WIDTH_QUERY = "(min-width: 48rem)";

/** The mode to show for this width: Split only where it fits. */
export function editorModeFor(wide: boolean, current: EditorMode): EditorMode {
  if (!wide && current === "split") return "write";
  return current;
}

/** The first mode: Split on wide screens, Write on phones. */
export function initialEditorMode(wide: boolean): EditorMode {
  return wide ? "split" : "write";
}
