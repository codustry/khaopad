/**
 * /admin/shop/customers — who buys (#366).
 *
 * Admin+ only, like Orders. One row per customer email: orders, amount
 * spent, last order, newsletter / marketing subscription, and whether a
 * customer account exists. Built from existing tables (orders, refunds
 * ledger, customer accounts, subscribers, marketing consent); see
 * $lib/server/shop/admin-customers. A row opens the orders list
 * searched by that email. Segments are out of scope.
 */
import { error, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { parsePage } from "$lib/pagination";
import {
  CUSTOMER_PAGE_SIZE,
  countCustomerViews,
  countCustomers,
  listCustomers,
  parseCustomerListQuery,
} from "$lib/server/shop/admin-customers";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ locals, platform, url }) => {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "admin")) {
    throw error(403, "Only admins and super admins can access this area.");
  }
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");

  const query = parseCustomerListQuery(url.searchParams);
  const page = parsePage(url.searchParams.get("page"));
  const [customers, total, counts] = await Promise.all([
    listCustomers(env.DB, query, {
      limit: CUSTOMER_PAGE_SIZE,
      offset: (page - 1) * CUSTOMER_PAGE_SIZE,
    }),
    countCustomers(env.DB, query),
    countCustomerViews(env.DB),
  ]);
  return {
    customers,
    total,
    counts,
    page,
    pageSize: CUSTOMER_PAGE_SIZE,
    sort: query.sorted ? query.sort : null,
    dir: query.dir,
  };
};
