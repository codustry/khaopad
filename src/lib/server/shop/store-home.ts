/**
 * Store Home (#363 5.2 plan item 1): the numbers and next actions an
 * Online store owner opens the admin for. Read-only, no schema change,
 * every number from our own tables:
 *
 *   - sales today / 7 days: Bangkok days (the orders metric strip's
 *     `parseDateRange` presets), money collected net of refunds (the
 *     finance report's `collectedOrderTotals`);
 *   - to fulfil / unpaid / refund due: the orders list's own tab rules
 *     (`countOrderViews`), so a card's number equals the tab it opens;
 *   - slips to review: the slip queue's open statuses;
 *   - out of / low stock: the products list's own index and filters;
 *   - payment health: which checkout methods can take money now (the
 *     checkout loader's rules) and the last verified gateway webhook;
 *   - top products: units and net line revenue over paid orders, 7 days;
 *   - checkout drop-off: `begin_checkout` sessions vs paid orders.
 *
 * Each part is best-effort: a missing table (older install, analytics
 * off) drops that part, never the whole Home.
 */
import { drizzle } from "drizzle-orm/d1";
import { countOrderViews, parseDateRange } from "$lib/server/shop/admin-orders";
import {
  LOW_STOCK_THRESHOLD,
  loadProductIndex,
  productMetrics,
} from "$lib/server/shop/admin-products";
import { collectedOrderTotals } from "$plugins/shop/finance-report";
import { resolveProviderForRequest } from "$plugins/shop/beam-config.server";
import { readPromptpayDirectSettings } from "$plugins/shop/promptpay-direct.server";
import { promptpayDirectProblem } from "$plugins/shop/promptpay-direct";
import { readCodSettings } from "$plugins/shop/cod.server";
import { OPEN_SLIP_STATUSES } from "$plugins/shop/slip-check";
import {
  UNPAID_PROMPTPAY_AFTER_MS,
  nextActions,
  type NextAction,
} from "$lib/shop/next-actions";

export const TOP_PRODUCTS_LIMIT = 5;
/** Gateways that confirm payments by webhook. */
const WEBHOOK_GATEWAYS = ["beam", "stripe"] as const;

type HomeEnv = Record<string, unknown> & {
  DB: D1Database;
  CONTENT_CACHE?: KVNamespace;
};

export type StoreHome = {
  sales: {
    today: { orders: number; revenueSatang: number };
    week: { orders: number; revenueSatang: number };
  };
  counts: {
    toFulfil: number;
    unpaid: number;
    refundDue: number;
    slipsToReview: number;
  };
  payments: {
    methods: {
      promptpayQr: boolean;
      card: boolean;
      promptpayDirect: boolean;
      cod: boolean;
    };
    /** Configured gateways and their last verified webhook (ISO or null). */
    gateways: Array<{ provider: string; lastWebhookAt: string | null }>;
  };
  topProducts: Array<{
    productId: string;
    title: string;
    units: number;
    revenueSatang: number;
  }>;
  funnel: { started: number | null; paid: number };
  actions: NextAction[];
  /** The products list's "low" rule, for the card's wording. */
  lowStockThreshold: number;
};

async function firstNumber(
  d1: D1Database,
  sql: string,
  ...binds: unknown[]
): Promise<number> {
  const row = await d1
    .prepare(sql)
    .bind(...binds)
    .first<{ n: number | null }>();
  return Number(row?.n ?? 0);
}

const ZERO_TOTALS = { orders: 0, revenueSatang: 0 };

export async function loadStoreHome(
  env: HomeEnv,
  now: Date,
  opts: { locale: string; canManageSecrets: boolean },
): Promise<StoreHome> {
  const d1 = env.DB;
  const db = drizzle(d1);
  const today = parseDateRange("today", now)!;
  const week = parseDateRange("7d", now)!;
  const hourAgo = new Date(
    now.getTime() - UNPAID_PROMPTPAY_AFTER_MS,
  ).toISOString();
  const soft = <T>(p: Promise<T>, fallback: T) => p.catch(() => fallback);
  const slipList = OPEN_SLIP_STATUSES.map((s) => `'${s}'`).join(",");

  const [
    salesToday,
    salesWeek,
    views,
    slipsToReview,
    unpaidPromptpay,
    productRows,
    beam,
    stripe,
    ppd,
    cod,
    topRows,
    started,
    paid,
    gatewayFacts,
  ] = await Promise.all([
    soft(collectedOrderTotals(d1, today.from), ZERO_TOTALS),
    soft(collectedOrderTotals(d1, week.from), ZERO_TOTALS),
    soft(countOrderViews(db), null),
    soft(
      firstNumber(
        d1,
        `SELECT count(*) AS n FROM shop_slip_checks WHERE status IN (${slipList})`,
      ),
      0,
    ),
    // Waiting for a PromptPay transfer (Beam QR or direct) for over an
    // hour. Orders with a slip already sent are the slip card's work.
    soft(
      firstNumber(
        d1,
        `SELECT count(*) AS n FROM shop_orders o
          WHERE o.financial_status = 'pending' AND o.status = 'pending'
            AND o.created_at < ?1
            AND EXISTS (SELECT 1 FROM shop_payment_transactions pt
                         WHERE pt.order_id = o.id AND pt.status = 'pending'
                           AND (pt.provider = 'promptpay_direct' OR pt.method = 'promptpay'))
            AND NOT EXISTS (SELECT 1 FROM shop_slip_checks sc
                             WHERE sc.order_id = o.id AND sc.status IN (${slipList}))`,
        hourAgo,
      ),
      0,
    ),
    soft(loadProductIndex(db, opts.locale), null),
    soft(resolveProviderForRequest(env, "beam"), null),
    soft(resolveProviderForRequest(env, "stripe"), null),
    soft(readPromptpayDirectSettings(d1), null),
    soft(readCodSettings(d1), null),
    soft(
      d1
        .prepare(
          `SELECT v.product_id AS productId,
                  coalesce(own.title, en.title, min(oi.title_snapshot)) AS title,
                  sum(oi.quantity) AS units,
                  sum(oi.line_subtotal_satang - oi.discount_allocated_satang) AS revenueSatang
             FROM shop_order_items oi
             JOIN shop_orders o ON o.id = oi.order_id
             JOIN shop_product_variants v ON v.id = oi.variant_id
             LEFT JOIN shop_product_localizations own
               ON own.product_id = v.product_id AND own.locale = ?3
             LEFT JOIN shop_product_localizations en
               ON en.product_id = v.product_id AND en.locale = 'en'
            WHERE o.created_at >= ?1 AND o.created_at < ?2
              AND o.financial_status IN ('paid', 'partially_refunded')
              AND oi.is_gift = 0
            GROUP BY v.product_id
            ORDER BY units DESC, revenueSatang DESC
            LIMIT ${TOP_PRODUCTS_LIMIT}`,
        )
        .bind(week.from, week.to, opts.locale)
        .all<StoreHome["topProducts"][number]>()
        .then((r) => r.results ?? []),
      [] as StoreHome["topProducts"],
    ),
    // Sessions that started a checkout in the window. null = the events
    // table can't be read, which is "not measured", not zero.
    soft<number | null>(
      firstNumber(
        d1,
        `SELECT count(DISTINCT session_id) AS n FROM events
          WHERE name = 'begin_checkout' AND ts >= ?1 AND ts < ?2`,
        week.from,
        week.to,
      ),
      null,
    ),
    soft(
      firstNumber(
        d1,
        `SELECT count(*) AS n FROM shop_orders
          WHERE created_at >= ?1 AND created_at < ?2
            AND channel = 'online_store'
            AND financial_status IN ('paid', 'partially_refunded', 'refunded')`,
        week.from,
        week.to,
      ),
      0,
    ),
    // Per gateway: payments it settled in the window, webhooks it sent in
    // the window, and the last webhook ever. Payments settled by polling
    // or the return page with no webhook at all means the webhook URL is
    // not registered (or its secret is wrong): the next customer who
    // closes the tab early is never marked paid.
    Promise.all(
      WEBHOOK_GATEWAYS.map(async (provider) => {
        const [settled, hooks, lastEvent, lastKv] = await Promise.all([
          soft(
            firstNumber(
              d1,
              `SELECT count(*) AS n FROM shop_payment_transactions
                WHERE provider = ?1 AND status = 'succeeded'
                  AND created_at >= ?2`,
              provider,
              week.from,
            ),
            0,
          ),
          soft(
            firstNumber(
              d1,
              `SELECT count(*) AS n FROM shop_payment_events
                WHERE provider = ?1 AND source = 'webhook' AND created_at >= ?2`,
              provider,
              week.from,
            ),
            0,
          ),
          soft(
            d1
              .prepare(
                `SELECT max(created_at) AS at FROM shop_payment_events
                  WHERE provider = ?1 AND source = 'webhook'`,
              )
              .bind(provider)
              .first<{ at: string | null }>()
              .then((r) => r?.at ?? null),
            null,
          ),
          soft(
            env.CONTENT_CACHE?.get(`shop:webhook:${provider}:lastAt`) ??
              Promise.resolve(null),
            null,
          ),
        ]);
        const candidates = [lastEvent, lastKv].filter(
          (x): x is string => typeof x === "string" && x.length > 0,
        );
        const lastWebhookAt = candidates.length
          ? candidates.reduce((a, b) => (a > b ? a : b))
          : null;
        const missing =
          settled > 0 &&
          hooks === 0 &&
          (lastWebhookAt === null || lastWebhookAt < week.from);
        return { provider, lastWebhookAt, missing };
      }),
    ),
  ]);

  const methods = {
    promptpayQr: beam !== null,
    card: beam !== null || stripe !== null,
    promptpayDirect: ppd !== null && promptpayDirectProblem(ppd) === null,
    cod: cod?.enabled === true,
  };
  const configured = new Set(
    [beam && "beam", stripe && "stripe"].filter(Boolean) as string[],
  );
  const gateways = gatewayFacts
    .filter((g) => configured.has(g.provider))
    .map((g) => ({ provider: g.provider, lastWebhookAt: g.lastWebhookAt }));
  const metrics = productRows ? productMetrics(productRows) : null;

  const counts = {
    toFulfil: views?.unfulfilled ?? 0,
    unpaid: views?.unpaid ?? 0,
    refundDue: views?.refund_due ?? 0,
    slipsToReview,
  };

  const actions = nextActions(
    {
      paymentMethodActive:
        methods.promptpayQr ||
        methods.card ||
        methods.promptpayDirect ||
        methods.cod,
      webhookMissing: gatewayFacts
        .filter((g) => g.missing && configured.has(g.provider))
        .map((g) => g.provider),
      slipsToReview,
      unpaidPromptpay,
      toFulfil: counts.toFulfil,
      refundDue: counts.refundDue,
      outOfStock: metrics?.outOfStock ?? 0,
      lowStock: metrics?.lowStock ?? 0,
      checkoutsStarted: started,
      checkoutsPaid: paid,
    },
    { canManageSecrets: opts.canManageSecrets },
  );

  return {
    sales: { today: salesToday, week: salesWeek },
    counts,
    payments: { methods, gateways },
    topProducts: topRows.map((r) => ({
      productId: r.productId,
      title: r.title,
      units: Number(r.units ?? 0),
      revenueSatang: Number(r.revenueSatang ?? 0),
    })),
    funnel: { started, paid },
    actions,
    lowStockThreshold: LOW_STOCK_THRESHOLD,
  };
}
