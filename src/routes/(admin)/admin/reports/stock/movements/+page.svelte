<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { ChevronRight, Download } from '@lucide/svelte';
	import {
		Banner,
		Button,
		Card,
		DataTable,
		FormField,
		StatCard,
		TextInput,
		Page,
		IndexTable,
		EmptyState,
		type Column
	} from '$lib/components/admin/kit';
	import type { Filter } from '$lib/components/admin';
	import { formatNumber } from '$lib/i18n/format';
	import { getLocale } from '$lib/paraglide/runtime';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { historyRefLink, locationLabel, reasonLabel } from '../../../shop/inventory/labels';
	import StockReportTabs from '../StockReportTabs.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Row = PageData['rows'][number];
	type SummaryRow = PageData['summary']['rows'][number];
	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const signed = (d: number) => (d > 0 ? `+${n(d)}` : n(d));
	const when = (iso: string) =>
		new Intl.DateTimeFormat(locale === 'th' ? 'th-TH' : 'en-GB', {
			dateStyle: 'medium',
			timeStyle: 'short',
			timeZone: 'Asia/Bangkok'
		}).format(new Date(iso));
	const itemName = (r: Row) =>
		r.productTitle ? (r.variantTitle ? `${r.productTitle} · ${r.variantTitle}` : r.productTitle) : (r.sku ?? r.variantId);
	const locName = (r: Row) => locationLabel({ id: r.locationId, name: r.locationName ?? r.locationId });

	const filters = $derived<Filter[]>([
		{
			param: 'reason',
			label: m.inv_reason(),
			options: data.reasons.map((r) => ({ value: r, label: reasonLabel(r) }))
		},
		...(data.locations.length > 1
			? [
					{
						param: 'location',
						label: m.inv_filter_location(),
						options: data.locations.map((l) => ({ value: l.id, label: locationLabel(l) }))
					}
				]
			: [])
	]);

	/** The current query without the cursor, plus `extra`. */
	function query(extra: Record<string, string> = {}): string {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a throwaway copy, never stored
		const q = new URLSearchParams(page.url.search);
		q.delete('page');
		for (const [k, v] of Object.entries(extra)) q.set(k, v);
		return q.toString();
	}
	const csvHref = $derived(`/admin/reports/stock/movements/csv?${query({ from: data.filters.from, to: data.filters.to })}`);
	const firstHref = $derived(`?${query()}`);
	const nextHref = $derived(data.nextCursor ? `?${query({ page: data.nextCursor })}` : null);
	const paged = $derived(page.url.searchParams.has('page'));

	const columns: Column<Row>[] = [
		{ key: 'date', header: m.shop_report_col_date(), cell: dateCell, class: 'whitespace-nowrap' },
		{ key: 'item', header: m.inv_col_product(), cell: itemCell, class: 'w-full max-w-0' },
		{ key: 'location', header: m.inv_filter_location(), cell: locationCell, priority: 3 },
		{ key: 'reason', header: m.inv_reason(), cell: reasonCell, priority: 2 },
		{ key: 'change', header: m.stock_report_col_change(), align: 'right', numeric: true, cell: changeCell },
		{ key: 'by', header: m.stock_report_col_by(), cell: byCell, priority: 3 }
	];
	const summaryColumns: Column<SummaryRow>[] = [
		{ key: 'reason', header: m.inv_reason(), cell: sumReasonCell, class: 'w-full' },
		{ key: 'movements', header: m.stock_report_col_movements(), align: 'right', numeric: true, cell: sumCountCell },
		{ key: 'in', header: m.stock_report_units_in(), align: 'right', numeric: true, cell: sumInCell },
		{ key: 'out', header: m.stock_report_units_out(), align: 'right', numeric: true, cell: sumOutCell }
	];
</script>

<svelte:head>
	<title>{m.stock_report_moves_title()} — {adminBrand()}</title>
</svelte:head>

{#snippet dateCell(r: Row)}<time datetime={r.createdAt}>{when(r.createdAt)}</time>{/snippet}
{#snippet itemCell(r: Row)}
	{#if r.productId}
		<a class="block truncate font-medium underline-offset-2 hover:underline" href={resolve('/(admin)/admin/shop/products/[id]', { id: r.productId })}>{itemName(r)}</a>
	{:else}
		<span class="block truncate font-medium">{itemName(r)}</span>
	{/if}
	{#if r.sku}<span class="type-caption block truncate text-muted-foreground">{r.sku}</span>{/if}
	{#if r.note}<span class="type-caption block truncate text-muted-foreground" title={r.note}>{r.note}</span>{/if}
{/snippet}
{#snippet locationCell(r: Row)}<span class="whitespace-nowrap">{locName(r)}</span>{/snippet}
{#snippet refLinkOf(r: Row)}
	{@const link = historyRefLink(r)}
	{#if link}
		{#if link.orderId}
			<a class="underline underline-offset-2" href={resolve('/(admin)/admin/shop/orders/[id]', { id: link.orderId })}>{link.label}</a>
		{:else if link.purchaseOrderId}
			<a class="underline underline-offset-2" href={resolve('/(admin)/admin/shop/purchase-orders/[id]', { id: link.purchaseOrderId })}>{link.label}</a>
		{:else if link.transferId}
			<a class="underline underline-offset-2" href={resolve('/(admin)/admin/shop/transfers/[id]', { id: link.transferId })}>{link.label}</a>
		{:else if link.countId}
			<a class="underline underline-offset-2" href={resolve('/(admin)/admin/shop/stock-counts/[id]', { id: link.countId })}>{link.label}</a>
		{:else}
			<span class="text-muted-foreground">{link.label}</span>
		{/if}
	{/if}
{/snippet}
{#snippet reasonCell(r: Row)}
	<span class="block whitespace-nowrap">{reasonLabel(r.reason)}</span>
	<span class="type-caption block">{@render refLinkOf(r)}</span>
{/snippet}
{#snippet changeCell(r: Row)}
	<span class="whitespace-nowrap font-semibold {r.delta < 0 ? 'text-[color:var(--admin-critical-text)]' : 'text-[color:var(--admin-success-text)]'}">{signed(r.delta)}</span>
{/snippet}
{#snippet byCell(r: Row)}<span class="whitespace-nowrap text-muted-foreground">{r.actorName ?? '—'}</span>{/snippet}

{#snippet mobileRow(r: Row)}
	<div class="flex items-baseline justify-between gap-3">
		<div class="type-body min-w-0 truncate font-medium">{itemName(r)}</div>
		<div class="type-body shrink-0 font-semibold tabular-nums {r.delta < 0 ? 'text-[color:var(--admin-critical-text)]' : 'text-[color:var(--admin-success-text)]'}">{signed(r.delta)}</div>
	</div>
	<p class="type-help ink-subdued mt-0.5">
		{reasonLabel(r.reason)} · {when(r.createdAt)}{#if data.locations.length > 1} · {locName(r)}{/if}
	</p>
	{#if historyRefLink(r) || r.sku}
		<p class="type-help mt-0.5">
			{#if r.sku}<span class="ink-subdued">{r.sku}</span>{/if}{#if r.sku && historyRefLink(r)}<span class="ink-subdued"> · </span>{/if}{@render refLinkOf(r)}
		</p>
	{/if}
{/snippet}

{#snippet sumReasonCell(r: SummaryRow)}{reasonLabel(r.reason)}{/snippet}
{#snippet sumCountCell(r: SummaryRow)}{n(r.movements)}{/snippet}
{#snippet sumInCell(r: SummaryRow)}{r.unitsIn ? `+${n(r.unitsIn)}` : '—'}{/snippet}
{#snippet sumOutCell(r: SummaryRow)}{r.unitsOut ? `−${n(r.unitsOut)}` : '—'}{/snippet}

{#snippet rangeForm()}
	<form method="GET" class="grid w-full grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
		{#each ['reason', 'location', 'sku'] as k (k)}
			{#if page.url.searchParams.get(k)}<input type="hidden" name={k} value={page.url.searchParams.get(k)} />{/if}
		{/each}
		<FormField label={m.shop_report_from()} class="min-w-0 sm:w-44">
			{#snippet control(a)}
				<TextInput id={a.id} name="from" type="date" value={data.filters.from} />
			{/snippet}
		</FormField>
		<FormField label={m.shop_report_to()} class="min-w-0 sm:w-44">
			{#snippet control(a)}
				<TextInput id={a.id} name="to" type="date" value={data.filters.to} />
			{/snippet}
		</FormField>
		<Button type="submit" variant="secondary" class="col-span-2 sm:col-span-1">{m.shop_report_apply()}</Button>
	</form>
{/snippet}

<Page
	width="wide"
	title={m.stock_report_title()}
	description={m.stock_report_moves_desc()}
	secondaryActions={[{ label: m.shop_report_export_csv(), href: csvHref, icon: Download }]}
>
	<div class="space-y-[var(--admin-space-section)]">
		<StockReportTabs current="movements" />

		{#if data.unknownSku}
			<Banner tone="attention">{m.stock_report_unknown_sku({ sku: data.filters.sku ?? '' })}</Banner>
		{/if}

		<div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
			<StatCard lead label={m.stock_report_col_movements()} value={n(data.summary.totals.movements)} />
			<StatCard label={m.stock_report_units_in()} value={n(data.summary.totals.unitsIn)} />
			<StatCard label={m.stock_report_units_out()} value={n(data.summary.totals.unitsOut)} />
			<StatCard label={m.stock_report_net()} value={signed(data.summary.totals.unitsIn - data.summary.totals.unitsOut)} />
		</div>

		<IndexTable
			caption={m.stock_report_moves_title()}
			{columns}
			rows={data.rows}
			getKey={(r) => r.id}
			searchParam="sku"
			searchPlaceholder={m.stock_report_sku_search()}
			{filters}
			toolbarExtra={rangeForm}
			{mobileRow}
		>
			{#snippet empty()}
				<EmptyState class="border-0" title={m.stock_report_moves_empty()} />
			{/snippet}
		</IndexTable>

		{#if paged || nextHref}
			<nav aria-label={m.stock_report_pages()} class="flex flex-wrap items-center justify-end gap-2">
				{#if paged}
					<Button variant="outline" size="sm" href={firstHref}>{m.stock_report_newest()}</Button>
				{/if}
				{#if nextHref}
					<Button variant="outline" size="sm" href={nextHref}>
						{m.stock_report_older()}
						<ChevronRight aria-hidden="true" />
					</Button>
				{/if}
			</nav>
		{/if}

		{#if data.summary.rows.length}
			<Card title={m.stock_report_by_reason()} flush>
				<DataTable columns={summaryColumns} rows={data.summary.rows} getKey={(r) => r.reason} scrollLabel={m.stock_report_by_reason()} bare />
			</Card>
		{/if}

		<p class="type-help ink-subdued">{m.stock_report_moves_note()}</p>
	</div>
</Page>
