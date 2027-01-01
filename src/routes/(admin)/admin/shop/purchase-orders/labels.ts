/**
 * Labels for the purchasing screens (#368, part 4): status badges and
 * error messages, shared by the list, the form and the detail page.
 */
import * as m from "$lib/paraglide/messages";
import type {
  BadgeProgress,
  BadgeTone,
} from "$lib/components/admin/status-map";

const STATUS: Record<
  string,
  { label: () => string; tone: BadgeTone; progress?: BadgeProgress }
> = {
  draft: { label: m.po_status_draft, tone: "neutral" },
  ordered: { label: m.po_status_ordered, tone: "info", progress: "incomplete" },
  partial: {
    label: m.po_status_partial,
    tone: "attention",
    progress: "partial",
  },
  received: {
    label: m.po_status_received,
    tone: "success",
    progress: "complete",
  },
  closed: { label: m.po_status_closed, tone: "neutral", progress: "complete" },
  cancelled: { label: m.po_status_cancelled, tone: "neutral" },
};

export function poStatus(status: string): {
  label: string;
  tone: BadgeTone;
  progress?: BadgeProgress;
} {
  const s = STATUS[status] ?? STATUS.draft;
  return { label: s.label(), tone: s.tone, progress: s.progress };
}

const ERRORS: Record<string, () => string> = {
  not_found: m.po_err_not_found,
  bad_line: m.po_err_bad_line,
  too_many_lines: m.po_err_too_many_lines,
  duplicate_line: m.po_err_duplicate_line,
  unknown_variant: m.po_err_unknown_variant,
  not_tracked: m.po_err_not_tracked,
  bad_supplier: m.po_err_bad_supplier,
  bad_location: m.po_err_bad_location,
  bad_date: m.po_err_bad_date,
  bad_currency: m.po_err_bad_line,
  no_lines: m.po_err_no_lines,
  supplier_required: m.po_err_supplier_required,
  not_editable: m.po_err_not_editable,
  bad_transition: m.po_err_bad_transition,
  nothing_to_receive: m.po_err_nothing_to_receive,
  over_receive: m.po_err_over_receive,
  conflict: m.po_err_conflict,
  bad_method: m.admin_toast_error,
  name_required: m.sup_err_name_required,
  name_too_long: m.sup_err_name_too_long,
  name_taken: m.sup_err_name_taken,
  bad_tax_id: m.sup_err_bad_tax_id,
  bad_branch: m.sup_err_bad_branch,
  bad_email: m.sup_err_bad_email,
  in_use: m.sup_err_in_use,
};

/** A server error code as a sentence. `managed` needs the app name. */
export function purchasingError(code: unknown, app: string | null): string {
  if (code === "managed") return m.po_err_managed({ app: app ?? "Tonbab" });
  return (ERRORS[String(code)] ?? m.admin_toast_error)();
}
