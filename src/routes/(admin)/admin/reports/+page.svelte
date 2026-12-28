<script lang="ts">
	import { Download } from '@lucide/svelte';
	import {
		Button,
		Card,
		FormField,
		StatCard,
		TextInput,
		Page,
		DataTable,
		type Column
	} from '$lib/components/admin/kit';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDay, formatMoney } from '$lib/i18n/format';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { DAY_COLUMN_PRIORITY } from './day-columns';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const money = (satang: number) => formatMoney(satang, getLocale());

	type DayRow = PageData['report']['days'][number];

	// Headers stay on one line (ออเดอร์ used to break mid-word at 375px).
	const nowrap = 'whitespace-nowrap';

	const columns: Column<DayRow>[] = [
		{ key: 'date', header: m.shop_report_col_date(), cell: dateCell, class: nowrap },
		{ key: 'orders', header: m.shop_report_col_orders(), align: 'right', numeric: true, cell: ordersCell, class: nowrap },
		{ key: 'gross', header: m.shop_report_gross(), align: 'right', numeric: true, cell: grossCell, class: nowrap, priority: DAY_COLUMN_PRIORITY.gross },
		{ key: 'discounts', header: m.shop_report_discounts(), align: 'right', numeric: true, cell: discountsCell, class: nowrap, priority: DAY_COLUMN_PRIORITY.discounts },
		{ key: 'net', header: m.shop_report_net(), align: 'right', numeric: true, cell: netCell, class: nowrap },
		{ key: 'vat', header: m.shop_report_vat(), align: 'right', numeric: true, cell: vatCell, class: nowrap, priority: DAY_COLUMN_PRIORITY.vat },
		{ key: 'refunds', header: m.shop_report_refunds(), align: 'right', numeric: true, cell: refundsCell, class: nowrap, priority: DAY_COLUMN_PRIORITY.refunds }
	];

	const csvHref = $derived(
		`/admin/reports/csv?from=${data.report.from}&to=${data.report.to}`
	);
</script>

{#snippet dateCell(r: DayRow)}
	<time datetime={r.date} title={r.date}>{formatDay(r.date, getLocale())}</time>
{/snippet}
{#snippet ordersCell(r: DayRow)}{r.orders}{/snippet}
{#snippet grossCell(r: DayRow)}{money(r.grossSatang)}{/snippet}
{#snippet discountsCell(r: DayRow)}{money(r.discountSatang)}{/snippet}
{#snippet netCell(r: DayRow)}{money(r.netSatang)}{/snippet}
{#snippet vatCell(r: DayRow)}
	{#if r.vatExclusiveSatang > 0}
		<div>{money(r.vatExclusiveSatang)} <span class="type-help ink-subdued">({m.shop_report_vat_exclusive_short()})</span></div>
	{/if}
	{#if r.vatIncludedSatang > 0}
		<div>{money(r.vatIncludedSatang)} <span class="type-help ink-subdued">({m.shop_report_vat_included_short()})</span></div>
	{/if}
	{#if r.vatExclusiveSatang === 0 && r.vatIncludedSatang === 0}—{/if}
{/snippet}
{#snippet refundsCell(r: DayRow)}
	{r.refundSatang > 0 ? money(r.refundSatang) : '—'}
{/snippet}

<svelte:head>
	<title>{m.shop_report_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	width="wide"
	title={m.shop_report_title()}
	secondaryActions={[{ label: m.shop_report_export_csv(), href: csvHref, icon: Download }]}
>
	<div class="space-y-[var(--admin-space-section)]">
		<!-- ใบกำกับภาษี groundwork: merchant identity from site settings.
		     The full per-order tax-invoice document is deferred. -->
		{#if data.merchant.legalName || data.merchant.taxId}
			<Card>
				{#if data.merchant.legalName}
					<p class="type-label">{data.merchant.legalName}</p>
				{/if}
				{#if data.merchant.taxId}
					<p class="type-help ink-subdued">
						{m.shop_report_tax_id()}: {data.merchant.taxId}
					</p>
				{/if}
			</Card>
		{/if}

		<form method="GET" class="flex flex-wrap items-end gap-3">
			<FormField label={m.shop_report_from()} class="min-w-0 flex-1 sm:flex-none">
				{#snippet control(a)}
					<TextInput id={a.id} name="from" type="date" value={data.report.from} class="sm:w-44" />
				{/snippet}
			</FormField>
			<FormField label={m.shop_report_to()} class="min-w-0 flex-1 sm:flex-none">
				{#snippet control(a)}
					<TextInput id={a.id} name="to" type="date" value={data.report.to} class="sm:w-44" />
				{/snippet}
			</FormField>
			<Button type="submit" variant="secondary" class="w-full sm:w-auto">{m.shop_report_apply()}</Button>
		</form>

		<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
			<StatCard label={m.shop_report_col_orders()} value={data.report.totals.orders} />
			<StatCard label={m.shop_report_gross()} value={money(data.report.totals.grossSatang)} />
			<StatCard label={m.shop_report_discounts()} value={money(data.report.totals.discountSatang)} />
			<StatCard label={m.shop_report_net()} value={money(data.report.totals.netSatang)} />
			<StatCard
				label={data.report.totals.vatIncludedSatang > 0 && data.report.totals.vatExclusiveSatang === 0
					? m.shop_report_vat_included()
					: m.shop_report_vat_collected()}
				value={money(data.report.totals.vatExclusiveSatang + data.report.totals.vatIncludedSatang)}
			/>
			<StatCard label={m.shop_report_refunds()} value={money(data.report.totals.refundSatang)} />
		</div>

		<p class="type-help ink-subdued">{m.shop_report_vat_note()}</p>

		<Card title={m.shop_report_by_day()} flush>
			<DataTable {columns} rows={data.report.days} getKey={(r) => r.date} scrollLabel={m.shop_report_by_day()} bare>
				{#snippet empty()}
					<p class="type-body ink-subdued">{m.shop_report_empty()}</p>
				{/snippet}
			</DataTable>
		</Card>
	</div>
</Page>
