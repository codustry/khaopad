<script lang="ts">
	/**
	 * Transfers (#368, part 5): stock moved from one location to another.
	 * Shipping takes it out of the source; receiving puts it in at the
	 * destination. Read-only while Tonbab owns stock.
	 */
	import { resolve } from '$app/paths';
	import { ArrowLeftRight, ClipboardCheck, MapPin, Plus } from '@lucide/svelte';
	import { Badge, Banner, Button } from '$lib/components/admin/kit';
	import { Page, IndexTable, EmptyState, type Column, type Filter, type IndexView } from '$lib/components/admin';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDate, formatNumber } from '$lib/i18n/format';
	import { locationLabel } from '../inventory/labels';
	import { transferStatus } from './labels';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type Row = PageData['rows'][number];

	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const readOnly = $derived(Boolean(data.stockOwner));
	const canCreate = $derived(!readOnly && data.canTransfer);
	const href = (r: Row) => resolve('/(admin)/admin/shop/transfers/[id]', { id: r.id });
	const from = (r: Row) => locationLabel({ id: r.fromLocationId, name: r.fromLocationName });
	const to = (r: Row) => locationLabel({ id: r.toLocationId, name: r.toLocationName });

	const views = $derived<IndexView[]>([
		{ label: m.po_view_all(), value: '', count: data.counts[''] ?? 0 },
		{ label: m.po_view_open(), value: 'open', count: data.counts.open ?? 0 },
		{ label: m.tr_status_draft(), value: 'draft', count: data.counts.draft ?? 0 },
		{ label: m.tr_status_in_transit(), value: 'in_transit', count: data.counts.in_transit ?? 0 },
		{ label: m.tr_status_received(), value: 'received', count: data.counts.received ?? 0 }
	]);

	const filters = $derived<Filter[]>(
		data.locations.length > 1
			? [
					{
						param: 'location',
						label: m.inv_filter_location(),
						options: data.locations.map((l) => ({ value: l.id, label: locationLabel(l) }))
					}
				]
			: []
	);

	const columns: Column<Row>[] = [
		{ key: 'number', header: m.po_col_number(), cell: numberCell },
		{ key: 'route', header: m.tr_col_route(), cell: routeCell, class: 'w-full max-w-0' },
		{ key: 'status', header: m.po_col_status(), cell: statusCell },
		{ key: 'units', header: m.tr_col_units(), align: 'right', numeric: true, cell: unitsCell, priority: 2 },
		{ key: 'date', header: m.tr_col_date(), cell: dateCell, priority: 3 }
	];
	const dateOf = (r: Row) => r.receivedAt ?? r.shippedAt ?? r.createdAt;
</script>

{#snippet emptyAction()}
	<Button href={resolve('/(admin)/admin/shop/transfers/new')}>
		<Plus aria-hidden="true" />
		{m.tr_create()}
	</Button>
{/snippet}

{#snippet locationsAction()}
	<Button href={resolve('/(admin)/admin/settings/locations')} variant="outline">
		<MapPin aria-hidden="true" />
		{m.tr_add_location()}
	</Button>
{/snippet}

{#snippet numberCell(r: Row)}
	<a class="whitespace-nowrap font-medium underline-offset-2 hover:underline" href={href(r)}>{r.number}</a>
{/snippet}

{#snippet routeCell(r: Row)}
	<span class="block truncate">{m.tr_route({ from: from(r), to: to(r) })}</span>
	{#if r.reference}
		<span class="block truncate type-caption text-muted-foreground">{m.po_reference_short({ ref: r.reference })}</span>
	{/if}
{/snippet}

{#snippet statusBadge(status: string)}
	<Badge {status} label={transferStatus(status).label} tone={transferStatus(status).tone} progress={transferStatus(status).progress} />
{/snippet}

{#snippet statusCell(r: Row)}
	{@render statusBadge(r.status)}
{/snippet}

{#snippet unitsCell(r: Row)}
	<span class="whitespace-nowrap tabular-nums">{n(r.units)}</span>
{/snippet}

{#snippet dateCell(r: Row)}
	<span class="whitespace-nowrap text-muted-foreground">{formatDate(dateOf(r), locale)}</span>
{/snippet}

{#snippet mobileCard(r: Row)}
	<span class="flex items-center justify-between gap-2">
		<span class="type-body font-semibold">{r.number}</span>
		{@render statusBadge(r.status)}
	</span>
	<span class="block truncate type-caption text-muted-foreground">{m.tr_route({ from: from(r), to: to(r) })}</span>
	<span class="mt-1 flex flex-wrap gap-x-3 type-caption">
		<span>{m.tr_units_count({ count: n(r.units) })}</span>
		<span class="text-muted-foreground">{formatDate(dateOf(r), locale)}</span>
	</span>
{/snippet}

<svelte:head>
	<title>{m.tr_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.tr_title()}
	description={m.tr_intro()}
	width="wide"
	backHref={resolve('/(admin)/admin/shop/inventory')}
	backLabel={m.inv_title()}
	primaryAction={canCreate ? { label: m.tr_create(), icon: Plus, href: resolve('/(admin)/admin/shop/transfers/new') } : undefined}
	secondaryActions={[{ label: m.sc_title(), icon: ClipboardCheck, href: resolve('/(admin)/admin/shop/stock-counts') }]}
>
	{#if data.stockOwner}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.tr_managed_banner({ app: data.stockOwner })}</Banner>
		</div>
	{:else if !data.canTransfer}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.tr_one_location()}</Banner>
		</div>
	{/if}

	<IndexTable
		caption={m.tr_title()}
		{columns}
		rows={data.rows}
		getKey={(r) => r.id}
		rowHref={href}
		rowLabel={(r) => r.number}
		mobileRow={mobileCard}
		{views}
		savedViews={data.savedViews}
		savedViewResource="transfers"
		searchPlaceholder={m.tr_search()}
		{filters}
		page={data.page}
		pageSize={data.pageSize}
		total={data.total}
	>
		{#snippet empty()}
			<EmptyState
				icon={ArrowLeftRight}
				title={m.tr_empty()}
				description={data.canTransfer ? m.tr_empty_help() : m.tr_one_location()}
				action={readOnly ? undefined : data.canTransfer ? emptyAction : locationsAction}
			/>
		{/snippet}
	</IndexTable>
</Page>
