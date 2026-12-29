<script lang="ts">
	/**
	 * Customers list (#366): one row per customer email with orders,
	 * amount spent, last order and subscription. A row opens Orders
	 * searched by that email (there is no customer page yet).
	 */
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Users } from '@lucide/svelte';
	import {
		Page,
		IndexTable,
		StatusBadge,
		EmptyState,
		type Column,
		type IndexView
	} from '$lib/components/admin';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatAdminDate, formatMoney, formatNumber } from '$lib/i18n/format';
	import { CUSTOMER_COLUMN_PRIORITY as P } from './list-columns';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type Customer = PageData['customers'][number];
	const locale = getLocale();

	const views = $derived<IndexView[]>([
		{ label: m.cms_filter_all(), value: '', count: data.counts.all },
		{ label: m.shop_customers_view_subscribed(), value: 'subscribed', count: data.counts.subscribed },
		{ label: m.shop_customers_view_repeat(), value: 'repeat', count: data.counts.repeat },
		...(data.counts.account > 0 || page.url.searchParams.get('view') === 'account'
			? [{ label: m.shop_customers_view_account(), value: 'account', count: data.counts.account }]
			: [])
	]);

	const rowHref = (c: Customer) =>
		`${resolve('/(admin)/admin/shop/orders')}?q=${encodeURIComponent(c.email)}`;
	const ordersText = (c: Customer) =>
		m.shop_customers_orders_count({ count: formatNumber(c.orders, locale) });
	const lastText = (c: Customer) =>
		c.lastOrderAt ? formatAdminDate(c.lastOrderAt, locale) : m.shop_customers_no_orders();

	const columns: Column<Customer>[] = [
		{ key: 'name', priority: P.customer, header: m.shop_admin_col_customer(), sortable: true, cell: customerCell },
		{ key: 'orders', priority: P.orders, header: m.shop_customers_col_orders(), align: 'right', numeric: true, sortable: true, cell: ordersCell, mobile: 'hidden' },
		{ key: 'spent', priority: P.spent, header: m.shop_customers_col_spent(), align: 'right', numeric: true, sortable: true, cell: spentCell, mobile: 'end' },
		{ key: 'last', priority: P.last, header: m.shop_customers_col_last_order(), sortable: true, cell: lastCell, mobile: 'hidden' },
		{ key: 'subscribed', priority: P.subscribed, header: m.shop_customers_col_subscribed(), cell: subscribedCell, mobile: 'hidden' },
		{ key: 'account', priority: P.account, header: m.shop_customers_col_account(), cell: accountCell, mobile: 'hidden' }
	];
</script>

{#snippet customerCell(c: Customer)}
	<span class="block max-w-[18rem] truncate font-medium">{c.name || c.email}</span>
	{#if c.name}
		<span class="type-help ink-subdued block max-w-[18rem] truncate">{c.email}</span>
	{/if}
{/snippet}

{#snippet ordersCell(c: Customer)}
	<span class="whitespace-nowrap tabular-nums">{formatNumber(c.orders, locale)}</span>
{/snippet}

{#snippet spentCell(c: Customer)}
	<span class="whitespace-nowrap font-medium tabular-nums">{formatMoney(c.spentSatang, locale)}</span>
{/snippet}

{#snippet lastCell(c: Customer)}
	<span class="whitespace-nowrap ink-subdued">{lastText(c)}</span>
{/snippet}

{#snippet subscribedBadge(c: Customer)}
	{#if c.subscribed}
		<StatusBadge status="subscribed" tone="success" label={m.shop_customers_subscribed()} />
	{:else}
		<StatusBadge status="not_subscribed" tone="neutral" label={m.shop_customers_not_subscribed()} />
	{/if}
{/snippet}

{#snippet subscribedCell(c: Customer)}
	{@render subscribedBadge(c)}
{/snippet}

{#snippet accountCell(c: Customer)}
	<span class="whitespace-nowrap ink-subdued">
		{c.hasAccount ? m.shop_customers_account_yes() : m.shop_customers_account_guest()}
	</span>
{/snippet}

{#snippet mobileCard(c: Customer)}
	<!-- Phone card: name and amount spent on line 1; orders, last order
	     and the subscription badge on line 2. -->
	<div class="flex items-baseline justify-between gap-3">
		<span class="type-label min-w-0 truncate">{c.name || c.email}</span>
		<span class="type-label shrink-0 tabular-nums">{formatMoney(c.spentSatang, locale)}</span>
	</div>
	<div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
		<span class="type-help ink-subdued min-w-0 truncate">
			{ordersText(c)} · {lastText(c)}
		</span>
		{#if c.subscribed}
			{@render subscribedBadge(c)}
		{/if}
	</div>
{/snippet}

<svelte:head>
	<title>{m.shop_customers_title()} — {adminBrand()}</title>
</svelte:head>

<Page title={m.shop_customers_title()} description={m.shop_customers_help()} width="wide">
	<IndexTable
		caption={m.shop_customers_caption()}
		{columns}
		rows={data.customers}
		getKey={(c) => c.email}
		{rowHref}
		mobileRow={mobileCard}
		rowLabel={(c) => c.name || c.email}
		{views}
		viewParam="view"
		searchPlaceholder={m.shop_customers_search()}
		sortKey={data.sort ?? undefined}
		sortDir={data.dir}
		page={data.page}
		pageSize={data.pageSize}
		total={data.total}
	>
		{#snippet empty()}
			<EmptyState icon={Users} title={m.shop_customers_empty()} description={m.shop_customers_empty_help()} />
		{/snippet}
	</IndexTable>
</Page>
