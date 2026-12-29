/**
 * Key-hygiene hint for attribute keys (#194).
 *
 * A key that bakes a context into its name — `nominal_speed_50hz`,
 * `nominal_speed_50_60_hz`, `power_230v` — can never align with its
 * siblings in compare(), because each context became a separate
 * attribute. The engine's answer is ONE attribute carrying QUALIFIED
 * values (#98: `attribute_values.qualifier`). This finds keys that look
 * like the first shape so the admin can suggest the second.
 *
 * Advisory only: nothing is blocked, the admin shows a hint next to the
 * key and offers rename.
 */

/** Frequency / voltage / phase suffixes: `_50hz`, `_50_60_hz`, `_230v`, `_3ph`. */
const CONTEXT_SUFFIX = /_((?:\d+_)*\d+_?(?:hz|v|ph))$/;

function compact(s: string): string {
  return s.replace(/_/g, "").toLowerCase();
}

/**
 * The suffix that looks like a qualifier, or null.
 *
 * `qualifiers` is the declared vocabulary across all attributes
 * (`attribute_definitions.qualifiers_json`); a key ending in one of them
 * (`_50hz` or `_50_hz` for `50hz`) is flagged, as is a generic
 * frequency/voltage/phase suffix even when nothing is declared yet.
 */
export function qualifierSuffix(
  key: string,
  qualifiers: readonly string[] = [],
): { suffix: string; suggestedKey: string } | null {
  const parts = key.split("_");
  // Longest declared match first: try every suffix of 1..n-1 parts.
  const declared = new Set(qualifiers.map(compact).filter(Boolean));
  if (declared.size > 0) {
    for (let i = 1; i < parts.length; i++) {
      const tail = parts.slice(i).join("_");
      if (declared.has(compact(tail))) {
        return { suffix: tail, suggestedKey: parts.slice(0, i).join("_") };
      }
    }
  }
  const m = CONTEXT_SUFFIX.exec(key);
  if (m && m.index > 0) {
    return { suffix: m[1], suggestedKey: key.slice(0, m.index) };
  }
  return null;
}
