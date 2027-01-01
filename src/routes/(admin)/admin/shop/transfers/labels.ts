/**
 * Labels for the transfer and stock-count screens (#368, part 5):
 * status badges and error messages.
 */
import * as m from "$lib/paraglide/messages";
import type {
  BadgeProgress,
  BadgeTone,
} from "$lib/components/admin/status-map";

type StatusLabel = {
  label: () => string;
  tone: BadgeTone;
  progress?: BadgeProgress;
};

const TRANSFER: Record<string, StatusLabel> = {
  draft: { label: m.tr_status_draft, tone: "neutral" },
  in_transit: {
    label: m.tr_status_in_transit,
    tone: "attention",
    progress: "partial",
  },
  received: {
    label: m.tr_status_received,
    tone: "success",
    progress: "complete",
  },
  cancelled: { label: m.tr_status_cancelled, tone: "neutral" },
};

const COUNT: Record<string, StatusLabel> = {
  draft: {
    label: m.sc_status_draft,
    tone: "info",
    progress: "incomplete",
  },
  applied: {
    label: m.sc_status_applied,
    tone: "success",
    progress: "complete",
  },
  cancelled: { label: m.sc_status_cancelled, tone: "neutral" },
};

function pick(table: Record<string, StatusLabel>, status: string) {
  const s = table[status] ?? Object.values(table)[0];
  return { label: s.label(), tone: s.tone, progress: s.progress };
}

export const transferStatus = (status: string) => pick(TRANSFER, status);
export const countStatus = (status: string) => pick(COUNT, status);

const ERRORS: Record<string, () => string> = {
  not_found: m.tr_err_not_found,
  bad_line: m.tr_err_bad_line,
  too_many_lines: m.tr_err_too_many_lines,
  duplicate_line: m.tr_err_duplicate_line,
  unknown_variant: m.tr_err_unknown_variant,
  not_tracked: m.tr_err_not_tracked,
  bad_location: m.tr_err_bad_location,
  same_location: m.tr_err_same_location,
  no_lines: m.tr_err_no_lines,
  not_editable: m.tr_err_not_editable,
  bad_transition: m.tr_err_bad_transition,
  short: m.tr_err_short,
  conflict: m.tr_err_conflict,
  bad_scope: m.sc_err_bad_scope,
  empty_scope: m.sc_err_empty_scope,
  nothing_counted: m.sc_err_nothing_counted,
};

/** A server error code as a sentence. `managed` needs the app name. */
export function stockOpsError(code: unknown, app: string | null): string {
  if (code === "managed") return m.tr_err_managed({ app: app ?? "Tonbab" });
  return (ERRORS[String(code)] ?? m.admin_toast_error)();
}
