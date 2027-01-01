<script lang="ts">
	import { Download } from '@lucide/svelte';
	import {
		Button,
		FormField,
		Select,
		StatCard,
		Page,
		IndexTable,
		EmptyState,
		type Column
	} from '$lib/components/admin/kit';
	import type { IndexView } from '$lib/components/admin';
	import { formatMoney, formatNumber } from '$lib/i18n/format';
	import { getLocale } from '$lib/paraglide/runtime';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { locationLabel } from '../../shop/inventory/labels';
	import StockReportTabs from './StockReportTabs.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Row = PageData['report']['rows'][number];
	const report = $derived(data.report);
	const locale = getLocale();
	const money = (s: number) => formatMoney(s, locale);
	const n = (v: number) => formatNumber(v, locale);

	const views: IndexView[] = [
		{ label: m.stock_report_by_location(), value: '' },
		{ label: m.stock_report_by_vendor(), value: 'vendor' }
	];

	const groupLabel = (r: Row) => {
		if (report.by === 'vendor') return r.key ?? m.stock_report_no_vendor();
		return locationLabel({ id: r.key ?? '', name: r.label ?? r.key ?? '' });
	};
	const share = (r: Row) =>
		report.totals.valueSatang > 0 ? `${Math.round((r.valueSatang / report.totals.valueSatang) * 100)}%` : '—';

	const columns = $derived<Column<Row>[]>([
		{
			key: 'key',
			header: report.by === 'vendor' ? m.shop_admin_vendor() : m.inv_filter_location(),
			cell: keyCell,
			class: 'w-full max-w-0'
		},
		{ key: 'items', header: m.stock_report_col_items(), align: 'right', numeric: true, cell: itemsCell, priority: 2 },
		{ key: 'units', header: m.stock_report_col_units(), align: 'right', numeric: true, cell: unitsCell },
		{ key: 'value', header: m.stock_report_col_value(), align: 'right', numeric: true, cell: valueCell },
		{ key: 'share', header: m.shop_mkt_col_share(), align: 'right', numeric: true, cell: shareCell, priority: 3 }
	]);

	const csvHref = $derived(
		`/admin/reports/stock/csv?${new URLSearchParams({
			by: report.by,
			...(report.location ? { location: report.location } : {})
		})}`
	);
</script>

<svelte:head>
	<title>{m.stock_report_value_title()} — {adminBrand()}</title>
</svelte:head>

{#snippet keyCell(r: Row)}
	<span class="block truncate font-medium {r.key === null ? 'text-muted-foreground' : ''}">{groupLabel(r)}</span>
	{#if r.missingCost > 0}
		<span class="type-caption block text-[color:var(--admin-attention-text)]">{m.stock_report_missing_cost({ count: n(r.missingCost) })}</span>
	{/if}
{/snippet}
{#snippet itemsCell(r: Row)}{n(r.items)}{/snippet}
{#snippet unitsCell(r: Row)}{n(r.units)}{/snippet}
{#snippet valueCell(r: Row)}<span class="whitespace-nowrap">{money(r.valueSatang)}</span>{/snippet}
{#snippet shareCell(r: Row)}{share(r)}{/snippet}

{#snippet mobileRow(r: Row)}
	<div class="flex items-baseline justify-between gap-3">
		<div class="type-body min-w-0 truncate font-medium">{groupLabel(r)}</div>
		<div class="type-body shrink-0 font-medium tabular-nums">{money(r.valueSatang)}</div>
	</div>
	<dl class="type-help ink-subdued mt-1 flex flex-wrap gap-x-3 gap-y-1">
		<div class="flex gap-1"><dt>{m.stock_report_col_units()}</dt><dd class="text-foreground tabular-nums">{n(r.units)}</dd></div>
		<div class="flex gap-1"><dt>{m.stock_report_col_items()}</dt><dd class="text-foreground tabular-nums">{n(r.items)}</dd></div>
		<div class="flex gap-1"><dt>{m.shop_mkt_col_share()}</dt><dd class="text-foreground tabular-nums">{share(r)}</dd></div>
	</dl>
	{#if r.missingCost > 0}
		<p class="type-help mt-1 text-[color:var(--admin-attention-text)]">{m.stock_report_missing_cost({ count: n(r.missingCost) })}</p>
	{/if}
{/snippet}

{#snippet locationForm()}
	{#if report.by === 'vendor' && data.locations.length > 1}
		<form method="GET" class="grid w-full grid-cols-1 items-end gap-3 sm:flex sm:flex-wrap">
			<input type="hidden" name="by" value="vendor" />
			<FormField label={m.inv_filter_location()} class="sm:w-56">
				{#snippet control(a)}
					<Select id={a.id} name="location" value={report.location ?? ''}>
						<option value="">{m.stock_report_all_locations()}</option>
						{#each data.locations as l (l.id)}
							<option value={l.id}>{locationLabel(l)}</option>
						{/each}
					</Select>
				{/snippet}
			</FormField>
			<Button type="submit" variant="secondary">{m.shop_report_apply()}</Button>
		</form>
	{/if}
{/snippet}

<Page
	width="wide"
	title={m.stock_report_title()}
	description={m.stock_report_value_desc()}
	secondaryActions={[{ label: m.shop_report_export_csv(), href: csvHref, icon: Download }]}
>
	<div class="space-y-[var(--admin-space-section)]">
		<StockReportTabs current="value" />

		<div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
			<StatCard lead label={m.stock_report_total_value()} value={money(report.totals.valueSatang)} />
			<StatCard label={m.stock_report_col_units()} value={n(report.totals.units)} />
			<StatCard label={m.stock_report_col_items()} value={n(report.totals.items)} />
			<StatCard
				label={m.stock_report_no_cost()}
				value={n(report.totals.missingCost)}
				tone={report.totals.missingCost > 0 ? 'warn' : 'neutral'}
				hint={m.stock_report_no_cost_hint()}
			/>
		</div>

		<IndexTable
			caption={m.stock_report_value_title()}
			{columns}
			rows={report.rows}
			getKey={(r) => r.key ?? '∅'}
			{views}
			viewParam="by"
			search={false}
			toolbarExtra={report.by === 'vendor' && data.locations.length > 1 ? locationForm : undefined}
			{mobileRow}
		>
			{#snippet empty()}
				<EmptyState class="border-0" title={m.stock_report_value_empty()} />
			{/snippet}
		</IndexTable>

		<p class="type-help ink-subdued">{m.stock_report_value_note()}</p>
	</div>
</Page>
