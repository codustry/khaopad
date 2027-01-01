/**
 * /admin/shop/transfers — stock moved between locations (#368, part 5).
 * Admin and super admin. Read-only while Tonbab owns stock.
 * Logic: $plugins/shop/transfers, $lib/server/shop/stock-ops-admin.
 */
import { parsePage } from "$lib/pagination";
import { stockOwner } from "$lib/server/connectors/tonbab";
import { listSavedViews } from "$lib/server/admin/saved-views";
import { stockOpsGuard } from "$lib/server/shop/stock-ops-guard";
import { listLocations } from "$plugins/shop/locations";
import {
  isTransferStatus,
  listTransfers,
  type TransferListQuery,
} from "$plugins/shop/transfers";
import type { PageServerLoad } from "./$types";

const PAGE_SIZE = 50;
const OPEN = new Set(["draft", "in_transit"]);

export const load: PageServerLoad = async ({ locals, platform, url }) => {
  const { user, env } = stockOpsGuard(locals, platform);
  const rawStatus = url.searchParams.get("status") ?? "";
  const query: TransferListQuery = {
    status:
      rawStatus === "open" || isTransferStatus(rawStatus) ? rawStatus : "",
    locationId: url.searchParams.get("location")?.slice(0, 64) || undefined,
    q: (url.searchParams.get("q") ?? "").trim().slice(0, 100) || undefined,
  };
  const page = parsePage(url.searchParams.get("page"));
  const [all, locations, owner, savedViews] = await Promise.all([
    // Status is filtered here, so the tabs can count every status.
    listTransfers(env.DB, { ...query, status: "" }),
    listLocations(env.DB),
    stockOwner(env.DB),
    listSavedViews(env.DB, user.id, "transfers"),
  ]);
  const counts: Record<string, number> = { "": all.length, open: 0 };
  for (const t of all) {
    counts[t.status] = (counts[t.status] ?? 0) + 1;
    if (OPEN.has(t.status)) counts.open += 1;
  }
  const rows = query.status
    ? all.filter((t) =>
        query.status === "open"
          ? OPEN.has(t.status)
          : t.status === query.status,
      )
    : all;
  const active = locations.filter((l) => l.active);
  return {
    counts,
    rows: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    total: rows.length,
    page,
    pageSize: PAGE_SIZE,
    locations: active.map((l) => ({ id: l.id, name: l.name })),
    canTransfer: active.length >= 2,
    stockOwner: owner?.name ?? null,
    savedViews,
  };
};
