/** Which description editor this browser last chose. Rich is the default. */
export type DescriptionMode = "rich" | "markdown";

export const RICH_MODE_STORAGE_KEY = "khaopad:editor:description-mode";

export function readRichMode(
  storage: Pick<Storage, "getItem"> | null | undefined,
): DescriptionMode {
  try {
    return storage?.getItem(RICH_MODE_STORAGE_KEY) === "markdown"
      ? "markdown"
      : "rich";
  } catch {
    return "rich";
  }
}
