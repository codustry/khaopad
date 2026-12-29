<script lang="ts">
	import { resolve } from '$app/paths';
	import { Button, StatCard } from '$lib/components/admin/kit';
	import { page } from '$app/state';
	import { normaliseViewQuery } from '$lib/view-query';
	import { ShoppingCart, Download } from '@lucide/svelte';
	import {
		Page,
		IndexTable,
		StatusBadge,
		EmptyState,
		type Column,
		type Filter,
		type IndexView
	} from '$lib/components/admin';
	import { statusLabel } from '$lib/components/admin/status-map';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatAdminDate, formatMoney, formatNumber } from '$lib/i18n/format';
	import { toCsv } from '$lib/shop/csv';
	import { ORDER_CSV_HEADER, orderCsvRecord } from '$lib/shop/order-csv';
	import { ORDER_COLUMN_PRIORITY as P } from './list-columns';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Order = PageData['orders'][number];

	const locale = getLocale();

	const views = $derived<IndexView[]>([
		{ label: m.cms_filter_all(), value: '', count: data.counts.all },
		{ label: m.shop_admin_view_unfulfilled(), value: 'unfulfilled', count: data.counts.unfulfilled },
		{ label: m.shop_admin_view_unpaid(), value: 'unpaid', count: data.counts.unpaid },
		{ label: m.shop_admin_view_open(), value: 'open', count: data.counts.open },
		{ label: m.shop_admin_view_closed(), value: 'closed', count: data.counts.closed },
		// Money owed back to a customer (an unresolved unapplied payment).
		// Only shown when there is some, or when the tab is open, so a
		// shop with nothing to refund keeps five tabs.
		...(data.counts.refund_due > 0 || page.url.searchParams.get('view') === 'refund_due'
			? [{ label: m.shop_admin_view_refund_due(), value: 'refund_due', count: data.counts.refund_due }]
			: [])
	]);

	const filters: Filter[] = [
		{
			param: 'payment',
			label: m.shop_admin_filter_payment(),
			options: ['pending', 'paid', 'partially_refunded', 'refunded', 'cancelled'].map((v) => ({
				value: v,
				label: statusLabel('payment', v)
			}))
		},
		{
			param: 'fulfillment',
			label: m.shop_admin_filter_fulfillment(),
			options: ['unfulfilled', 'fulfilled', 'delivered'].map((v) => ({
				value: v,
				label: statusLabel('fulfillment', v)
			}))
		},
		{
			param: 'date',
			label: m.shop_admin_filter_date(),
			type: 'date',
			options: [
				{ value: 'today', label: m.shop_admin_date_today() },
				{ value: '7d', label: m.shop_admin_date_7d() },
				{ value: '30d', label: m.shop_admin_date_30d() },
				{ value: 'month', label: m.shop_admin_date_month() }
			]
		}
	];

	let selected = $state<string[]>([]);
	// A row hidden by a filter change must not stay selected.
	$effect(() => {
		const visible = new Set(data.orders.map((o) => o.id));
		const kept = selected.filter((id) => visible.has(id));
		if (kept.length !== selected.length) selected = kept;
	});

	/** Client-side CSV of the selected rows. Writes nothing on the server. */
	function exportSelected() {
		const rows = data.orders.filter((o) => selected.includes(o.id));
		// Same columns as the full export (/admin/shop/orders/export.csv).
		const blob = new Blob([toCsv(ORDER_CSV_HEADER, rows.map(orderCsvRecord))], {
			type: 'text/csv;charset=utf-8'
		});
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `orders-${new Date().toISOString().slice(0, 10)}.csv`;
		a.click();
		URL.revokeObjectURL(a.href);
	}

	// ── Metric strip (#365) ─────────────────────────────────────────
	const periods = $derived([
		{ value: 'today', label: m.shop_admin_date_today() },
		{ value: '7d', label: m.shop_admin_date_7d() },
		{ value: '30d', label: m.shop_admin_date_30d() }
	]);
	/** The current address with another period; the table's filters stay. */
	function periodHref(value: string): string {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a throwaway copy, never stored
		const params = new URLSearchParams(page.url.searchParams);
		params.set('period', value);
		return `?${params.toString()}`;
	}
	const num = (n: number) => formatNumber(n, locale);

	/** Full-list CSV: the table's current filters and search, every page. */
	const exportHref = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a throwaway copy, never stored
		const params = new URLSearchParams(page.url.searchParams);
		params.delete('page');
		params.delete('period');
		const q = params.toString();
		return `${resolve('/(admin)/admin/shop/orders/export.csv')}${q ? `?${q}` : ''}`;
	});

	/**
	 * Row links carry the list's query as `from`, so the order page's
	 * previous / next arrows walk this exact filtered list.
	 */
	const fromQuery = $derived(normaliseViewQuery(page.url.searchParams));
	const rowHref = (o: Order) =>
		`${resolve('/(admin)/admin/shop/orders/[id]', { id: o.id })}${fromQuery ? `?from=${encodeURIComponent(fromQuery)}` : ''}`;

	const channelLabel = (c: string) =>
		c === 'online_store'
			? m.shop_admin_channel_online_store()
			: c.endsWith('_pos') || c === 'pos'
				? m.shop_admin_channel_pos()
				: c;

	const columns: Column<Order>[] = [
		{ key: 'order', priority: P.order, header: m.shop_admin_col_order(), sortable: true, cell: orderCell },
		{ key: 'placed', priority: P.placed, header: m.shop_admin_col_placed(), sortable: true, cell: placedCell },
		{ key: 'customer', priority: P.customer, header: m.shop_admin_col_customer(), cell: customerCell, mobile: 'hidden' },
		{ key: 'total', priority: P.total, header: m.shop_admin_col_total(), align: 'right', numeric: true, sortable: true, cell: totalCell, mobile: 'end' },
		{ key: 'payment', priority: P.payment, header: m.shop_admin_col_payment(), cell: paymentCell },
		{ key: 'fulfillment', priority: P.fulfillment, header: m.shop_admin_col_fulfillment(), cell: fulfillmentCell },
		{ key: 'items', priority: P.items, header: m.shop_admin_col_items(), cell: itemsCell, mobile: 'hidden' },
		{ key: 'channel', priority: P.channel, header: m.shop_admin_col_channel(), cell: channelCell, mobile: 'hidden' }
	];
</script>

{#snippet orderCell(order: Order)}
	<span class="whitespace-nowrap">{order.orderNumber}</span>
{/snippet}

{#snippet placedCell(order: Order)}
	<span class="whitespace-nowrap text-muted-foreground">{formatAdminDate(order.createdAt, locale)}</span>
{/snippet}

{#snippet customerCell(order: Order)}
	<span class="block max-w-[16rem] truncate">{order.customerName || order.email}</span>
	{#if order.customerName}
		<span class="block max-w-[16rem] truncate text-xs text-muted-foreground">{order.email}</span>
	{/if}
{/snippet}

{#snippet paymentCell(order: Order)}
	<!--
		#109: payment and fulfilment are independent state machines, so
		each gets its own labelled column (Polaris).
	-->
	<StatusBadge domain="payment" status={order.financialStatus} />
{/snippet}

{#snippet fulfillmentCell(order: Order)}
	<div class="flex flex-wrap items-center gap-1">
		{#if order.status === 'cancelled'}
			<StatusBadge domain="order" status="cancelled" />
		{:else}
			<StatusBadge domain="fulfillment" status={order.fulfillmentStatus} />
		{/if}
		{#if order.returnStatus}
			<StatusBadge domain="return" status={order.returnStatus} />
		{/if}
		{@render refundDueBadge(order)}
	</div>
{/snippet}

{#snippet refundDueBadge(order: Order)}
	{#if order.refundDueSatang > 0}
		<StatusBadge
			status="refund_due"
			tone="critical"
			label={m.shop_admin_refund_due_badge({ amount: formatMoney(order.refundDueSatang, locale) })}
		/>
	{/if}
{/snippet}

{#snippet totalCell(order: Order)}
	<span class="whitespace-nowrap font-medium">{formatMoney(order.totalSatang, locale)}</span>
{/snippet}

{#snippet channelCell(order: Order)}
	<span class="whitespace-nowrap text-muted-foreground">{channelLabel(order.channel)}</span>
{/snippet}

{#snippet mobileCard(order: Order)}
	<!-- Phone card (benchmark §4.2): number · date and the total on line 1,
	     customer and both status badges on line 2. -->
	<div class="flex items-baseline justify-between gap-3 text-sm">
		<span class="min-w-0 truncate">
			<span class="font-semibold">{order.orderNumber}</span>
			<span class="text-muted-foreground"> · {formatAdminDate(order.createdAt, locale)}</span>
		</span>
		<span class="shrink-0 font-semibold tabular-nums">{formatMoney(order.totalSatang, locale)}</span>
	</div>
	<div class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
		<span class="min-w-0 max-w-full truncate text-[13px] text-muted-foreground">{order.customerName || order.email}</span>
		<StatusBadge domain="payment" status={order.financialStatus} />
		{#if order.status === 'cancelled'}
			<StatusBadge domain="order" status="cancelled" />
		{:else}
			<StatusBadge domain="fulfillment" status={order.fulfillmentStatus} />
		{/if}
		{@render refundDueBadge(order)}
	</div>
{/snippet}

{#snippet itemsCell(order: Order)}
	<span class="whitespace-nowrap text-muted-foreground tabular-nums">
		{m.shop_admin_items_count({ count: String(order.itemCount) })}
	</span>
{/snippet}

<svelte:head>
	<title>{m.shop_admin_orders()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.shop_admin_orders()}
	width="wide"
	secondaryActions={[{ label: m.shop_admin_export_csv(), icon: Download, href: exportHref }]}
>
	<section aria-labelledby="order-metrics-title" class="mb-[var(--admin-space-section)]">
		<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
			<h2 id="order-metrics-title" class="type-label ink-subdued">{m.shop_metrics_title()}</h2>
			<nav aria-label={m.shop_metrics_period()} class="inline-flex rounded-md border border-border p-0.5">
				{#each periods as p (p.value)}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- relative query-only href on the current route -->
					<a href={periodHref(p.value)}
						data-sveltekit-noscroll
						data-sveltekit-replacestate
						aria-current={data.metrics.period === p.value ? 'true' : undefined}
						class="type-caption inline-flex min-h-11 min-w-11 items-center justify-center rounded px-2.5 font-medium md:min-h-0 md:min-w-0 md:py-1 text-muted-foreground hover:text-foreground aria-[current]:bg-muted aria-[current]:text-foreground"
					>
						{p.label}
					</a>
				{/each}
			</nav>
		</div>
		<!-- Phones: one row to swipe, so the list stays near the top. -->
		<div
			class="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:scroll-px-0 sm:px-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:pb-0"
		>
			<StatCard class="min-w-[9.5rem] flex-1 snap-start lg:min-w-0" label={m.shop_metrics_orders()} value={num(data.metrics.orders)} />
			<StatCard class="min-w-[9.5rem] flex-1 snap-start lg:min-w-0" label={m.shop_metrics_items()} value={num(data.metrics.items)} />
			<StatCard class="min-w-[9.5rem] flex-1 snap-start lg:min-w-0" label={m.shop_metrics_fulfilled()} value={num(data.metrics.fulfilled)} />
			<StatCard
				class="min-w-[9.5rem] flex-1 snap-start lg:min-w-0"
				label={m.shop_metrics_unpaid()}
				value={num(data.metrics.unpaid)}
				tone={data.metrics.unpaid > 0 ? 'warn' : 'neutral'}
				href={data.metrics.unpaid > 0 ? `?view=unpaid&date=${data.metrics.period}` : undefined}
			/>
		</div>
	</section>

	<IndexTable
		caption={m.shop_admin_orders_caption()}
		{columns}
		rows={data.orders}
		getKey={(o) => o.id}
		{rowHref}
		mobileRow={mobileCard}
		rowLabel={(o) => o.orderNumber}
		{views}
		viewParam="view"
		savedViews={data.savedViews}
		savedViewResource="orders"
		searchPlaceholder={m.shop_search_orders()}
		{filters}
		sortKey={data.sort ?? undefined}
		sortDir={data.dir}
		selectable
		{selected}
		onSelectionChange={(keys) => (selected = keys)}
		page={data.page}
		pageSize={data.pageSize}
		total={data.total}
	>
		{#snippet bulkActions()}
			<Button variant="outline" size="sm" onclick={exportSelected}>
				<Download aria-hidden="true" />
				{m.admin_export_selected()}
			</Button>
		{/snippet}
		{#snippet empty()}
			<EmptyState icon={ShoppingCart} title={m.shop_admin_no_orders()} />
		{/snippet}
	</IndexTable>
</Page>
