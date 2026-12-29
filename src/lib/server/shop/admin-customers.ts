/**
 * Customers list read model (#366). No new table.
 *
 * A customer is one normalised email, the same key the engine already
 * uses everywhere: guest checkout stores orders by `shop_orders.email`,
 * customer accounts match their order history by email (see
 * $lib/server/account), and marketing consent is keyed by email. So the
 * list is the union of everyone who ordered and every customer account,
 * with:
 *
 *  - orders: every order except the cancelled-unpaid ones;
 *  - amount spent: totals of orders that were paid (paid, partially
 *    refunded, refunded) minus refunds in the adjustments ledger, the
 *    same "collected" rule as the finance report;
 *  - last order: the newest order of any state;
 *  - subscribed: a confirmed, not unsubscribed newsletter subscriber, or
 *    email marketing consent given at checkout / in the account;
 *  - account: whether a customer account exists for the email.
 *
 * Queries start with SELECT (subqueries, not WITH) so the SQLite test
 * shim reads their rows the same way D1 does.
 */
import { escapeLike } from "$lib/server/content/providers/d1";

export const CUSTOMER_PAGE_SIZE = 50;

export const CUSTOMER_SORTS = ["last", "orders", "spent", "name"] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

export const CUSTOMER_VIEWS = ["subscribed", "repeat", "account"] as const;
export type CustomerView = (typeof CUSTOMER_VIEWS)[number];

export type CustomerListQuery = {
  q: string;
  view: CustomerView | null;
  sort: CustomerSort;
  dir: "asc" | "desc";
  /** Whether the table's own sort is in use (vs the default order). */
  sorted: boolean;
};

export type CustomerRow = {
  email: string;
  name: string | null;
  orders: number;
  spentSatang: number;
  lastOrderAt: string | null;
  subscribed: boolean;
  hasAccount: boolean;
};

function pick<T extends string>(
  list: ReadonlyArray<T>,
  raw: string | null,
): T | null {
  return raw && (list as ReadonlyArray<string>).includes(raw)
    ? (raw as T)
    : null;
}

export function parseCustomerListQuery(
  params: URLSearchParams,
): CustomerListQuery {
  const sort = pick(CUSTOMER_SORTS, params.get("sort"));
  return {
    q: (params.get("q") ?? "").trim().slice(0, 100),
    view: pick(CUSTOMER_VIEWS, params.get("view")),
    // No sort chosen: newest last order first. A column sort follows the
    // table's ?sort=&dir= (asc unless dir=desc), like the other lists.
    ...(sort
      ? { sort, dir: params.get("dir") === "desc" ? "desc" : "asc" }
      : { sort: "last" as const, dir: "desc" as const }),
    sorted: sort !== null,
  };
}

/** One row per email with every figure; filters apply on top. */
const BASE = `
  SELECT k.email AS email,
         COALESCE(nm.name, usr.name) AS name,
         COALESCE(ord.orders, 0) AS orders,
         COALESCE(ord.gross, 0) - COALESCE(ref.refunded, 0) AS spent,
         ord.last_at AS last_order_at,
         CASE WHEN sub.email IS NOT NULL OR mc.email IS NOT NULL THEN 1 ELSE 0 END AS subscribed,
         CASE WHEN usr.email IS NOT NULL THEN 1 ELSE 0 END AS has_account
    FROM (
      SELECT lower(trim(email)) AS email FROM shop_orders
      UNION
      SELECT lower(trim(email)) FROM users WHERE role = 'customer'
    ) k
    LEFT JOIN (
      SELECT lower(trim(email)) AS email,
             SUM(CASE WHEN financial_status <> 'cancelled' THEN 1 ELSE 0 END) AS orders,
             SUM(CASE WHEN financial_status IN ('paid','partially_refunded','refunded')
                      THEN total_satang ELSE 0 END) AS gross,
             MAX(created_at) AS last_at
        FROM shop_orders GROUP BY 1
    ) ord ON ord.email = k.email
    LEFT JOIN (
      SELECT lower(trim(o.email)) AS email, SUM(ABS(a.amount_satang)) AS refunded
        FROM shop_order_adjustments a
        JOIN shop_orders o ON o.id = a.order_id
       WHERE a.kind IN ('refund_full','refund_partial')
       GROUP BY 1
    ) ref ON ref.email = k.email
    LEFT JOIN (
      SELECT email, name FROM (
        SELECT lower(trim(email)) AS email,
               NULLIF(trim(json_extract(shipping_address_json, '$.name')), '') AS name,
               ROW_NUMBER() OVER (PARTITION BY lower(trim(email)) ORDER BY created_at DESC, id DESC) AS rn
          FROM shop_orders
         WHERE NULLIF(trim(json_extract(shipping_address_json, '$.name')), '') IS NOT NULL
      ) WHERE rn = 1
    ) nm ON nm.email = k.email
    LEFT JOIN (
      SELECT lower(trim(email)) AS email, MIN(NULLIF(trim(name), '')) AS name
        FROM users WHERE role = 'customer' GROUP BY 1
    ) usr ON usr.email = k.email
    LEFT JOIN (
      SELECT DISTINCT lower(trim(email)) AS email FROM subscribers
       WHERE confirmed_at IS NOT NULL AND unsubscribed_at IS NULL
    ) sub ON sub.email = k.email
    LEFT JOIN (
      SELECT lower(trim(email)) AS email FROM customer_marketing_consent WHERE email_opt_in = 1
    ) mc ON mc.email = k.email
   WHERE k.email <> ''`;

function where(q: CustomerListQuery): { sql: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  if (q.q) {
    params.push(`%${escapeLike(q.q.toLowerCase())}%`);
    const n = params.length;
    parts.push(
      `(c.email LIKE ?${n} ESCAPE '\\' OR lower(coalesce(c.name, '')) LIKE ?${n} ESCAPE '\\')`,
    );
  }
  if (q.view === "subscribed") parts.push("c.subscribed = 1");
  if (q.view === "repeat") parts.push("c.orders >= 2");
  if (q.view === "account") parts.push("c.has_account = 1");
  return { sql: parts.length ? `WHERE ${parts.join(" AND ")}` : "", params };
}

/** Whitelisted ORDER BY; `sort` never reaches SQL as text. */
function orderBy(q: CustomerListQuery): string {
  const dir = q.dir === "asc" ? "ASC" : "DESC";
  switch (q.sort) {
    case "orders":
      return `c.orders ${dir}, c.last_order_at DESC, c.email`;
    case "spent":
      return `c.spent ${dir}, c.last_order_at DESC, c.email`;
    case "name":
      return `lower(coalesce(c.name, c.email)) ${dir}, c.email`;
    default:
      // Customers with no order (accounts only) go last either way.
      return `c.last_order_at IS NULL, c.last_order_at ${dir}, c.email`;
  }
}

export async function listCustomers(
  d1: D1Database,
  q: CustomerListQuery,
  page: { limit: number; offset: number },
): Promise<CustomerRow[]> {
  const w = where(q);
  const n = w.params.length;
  const res = await d1
    .prepare(
      `SELECT * FROM (${BASE}) c ${w.sql} ORDER BY ${orderBy(q)} LIMIT ?${n + 1} OFFSET ?${n + 2}`,
    )
    .bind(...w.params, page.limit, page.offset)
    .all<{
      email: string;
      name: string | null;
      orders: number;
      spent: number;
      last_order_at: string | null;
      subscribed: number;
      has_account: number;
    }>();
  return (res.results ?? []).map((r) => ({
    email: r.email,
    name: r.name,
    orders: Number(r.orders ?? 0),
    spentSatang: Number(r.spent ?? 0),
    lastOrderAt: r.last_order_at,
    subscribed: Number(r.subscribed) === 1,
    hasAccount: Number(r.has_account) === 1,
  }));
}

export async function countCustomers(
  d1: D1Database,
  q: CustomerListQuery,
): Promise<number> {
  const w = where(q);
  const row = await d1
    .prepare(`SELECT COUNT(*) AS n FROM (${BASE}) c ${w.sql}`)
    .bind(...w.params)
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/** Tab counts: all, subscribed, repeat buyers, accounts. */
export async function countCustomerViews(d1: D1Database): Promise<{
  all: number;
  subscribed: number;
  repeat: number;
  account: number;
}> {
  const row = await d1
    .prepare(
      `SELECT COUNT(*) AS all_n,
              SUM(c.subscribed) AS subscribed_n,
              SUM(CASE WHEN c.orders >= 2 THEN 1 ELSE 0 END) AS repeat_n,
              SUM(c.has_account) AS account_n
         FROM (${BASE}) c`,
    )
    .first<{
      all_n: number;
      subscribed_n: number | null;
      repeat_n: number | null;
      account_n: number | null;
    }>();
  return {
    all: Number(row?.all_n ?? 0),
    subscribed: Number(row?.subscribed_n ?? 0),
    repeat: Number(row?.repeat_n ?? 0),
    account: Number(row?.account_n ?? 0),
  };
}
