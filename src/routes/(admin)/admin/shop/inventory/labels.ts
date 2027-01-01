/**
 * Labels for the inventory screens: ledger reasons, where a movement
 * came from, and location names. Shared by the table, the history
 * drawer and the import page.
 */
import * as m from "$lib/paraglide/messages";

const REASONS: Record<string, () => string> = {
  sale: m.inv_reason_sale,
  return: m.inv_reason_return,
  refund_restock: m.inv_reason_refund_restock,
  adjust_received: m.inv_reason_adjust_received,
  adjust_correction: m.inv_reason_adjust_correction,
  adjust_damaged: m.inv_reason_adjust_damaged,
  adjust_theft: m.inv_reason_adjust_theft,
  adjust_lost: m.inv_reason_adjust_lost,
  count: m.inv_reason_count,
  transfer_out: m.inv_reason_transfer_out,
  transfer_in: m.inv_reason_transfer_in,
  po_receive: m.inv_reason_po_receive,
  pos_sale: m.inv_reason_pos_sale,
  sync: m.inv_reason_sync,
};

export function reasonLabel(reason: string): string {
  return (REASONS[reason] ?? (() => reason))();
}

/**
 * A location's display name. The seeded location keeps its translated
 * name until someone renames it.
 */
export function locationLabel(l: { id: string; name: string }): string {
  return l.id === "default" && l.name === "Main location"
    ? m.inv_location_default()
    : l.name;
}

/** Where a ledger row points: a label, plus the record to link to. */
export function historyRefLink(h: {
  refType: string | null;
  refId: string | null;
  refLabel: string | null;
}): {
  label: string;
  orderId?: string;
  productId?: string;
  purchaseOrderId?: string;
  transferId?: string;
  countId?: string;
} | null {
  if (!h.refType) return null;
  switch (h.refType) {
    case "order":
    case "external_order":
      return h.refId
        ? {
            label: m.inv_history_order({ number: h.refLabel ?? h.refId }),
            orderId: h.refId,
          }
        : null;
    case "product":
      return h.refId
        ? {
            label: m.inv_history_product(),
            productId: h.refId,
          }
        : null;
    case "purchase_order":
      return h.refId
        ? {
            label: m.po_history_ref({ number: h.refLabel ?? h.refId }),
            purchaseOrderId: h.refId,
          }
        : null;
    case "transfer":
      return h.refId
        ? {
            label: m.tr_history_ref({ number: h.refLabel ?? h.refId }),
            transferId: h.refId,
          }
        : null;
    case "stock_count":
      return h.refId
        ? {
            label: m.sc_history_ref({ number: h.refLabel ?? h.refId }),
            countId: h.refId,
          }
        : null;
    case "import":
      return { label: m.inv_history_import() };
    case "api_key":
      return { label: m.inv_history_external() };
    case "connector":
      return { label: m.inv_history_connector() };
    default:
      return null;
  }
}
