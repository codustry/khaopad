<script lang="ts">
	import { Download } from '@lucide/svelte';
	import {
		Button,
		FormField,
		Select,
		StatCard,
		TextInput,
		Page,
		IndexTable,
		EmptyState,
		type Column
	} from '$lib/components/admin/kit';
	import type { IndexView } from '$lib/components/admin';
	import { formatSatang, type Satang } from '$plugins/shop/money';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Row = PageData['report']['rows'][number];
	const report = $derived(data.report);

	const CHANNEL_LABELS: Record<string, () => string> = {
		direct: m.shop_mkt_channel_direct,
		organic_search: m.shop_mkt_channel_organic_search,
		paid_search: m.shop_mkt_channel_paid_search,
		social: m.shop_mkt_channel_social,
		paid_social: m.shop_mkt_channel_paid_social,
		email: m.shop_mkt_channel_email,
		affiliate: m.shop_mkt_channel_affiliate,
		referral: m.shop_mkt_channel_referral
	};

	const dimensionLabel = $derived(
		{
			channel: m.shop_mkt_by_channel(),
			source: m.shop_mkt_by_source(),
			campaign: m.shop_mkt_by_campaign(),
			discount: m.shop_mkt_by_discount()
		}[report.by]
	);

	// Tabs set ?by=; "" is the channel view so the default URL stays clean.
	const views: IndexView[] = [
		{ label: m.shop_mkt_by_channel(), value: '' },
		{ label: m.shop_mkt_by_source(), value: 'source' },
		{ label: m.shop_mkt_by_campaign(), value: 'campaign' },
		{ label: m.shop_mkt_by_discount(), value: 'discount' }
	];

	const columns = $derived<Column<Row>[]>([
		{ key: 'key', header: dimensionLabel, cell: keyCell },
		...(report.by === 'source'
			? [{ key: 'medium', header: m.shop_mkt_col_medium(), cell: mediumCell }]
			: []),
		{ key: 'orders', header: m.shop_report_col_orders(), align: 'right', numeric: true, cell: ordersCell },
		{ key: 'revenue', header: m.shop_mkt_col_revenue(), align: 'right', numeric: true, cell: revenueCell },
		{ key: 'aov', header: m.shop_mkt_col_aov(), align: 'right', numeric: true, cell: aovCell },
		{ key: 'net', header: m.shop_mkt_col_net(), align: 'right', numeric: true, cell: netCell, class: 'hidden md:table-cell', mobile: 'hidden' },
		{ key: 'share', header: m.shop_mkt_col_share(), align: 'right', numeric: true, cell: shareCell }
	]);

	const query = $derived(
		new URLSearchParams({
			from: report.from,
			to: report.to,
			by: report.by,
			model: report.model
		}).toString()
	);
	const csvHref = $derived(`/admin/reports/marketing/csv?${query}`);

	const money = (s: number) => formatSatang(s as Satang, 'th');
	const share = (r: Row) =>
		report.totals.revenueSatang > 0
			? `${Math.round((r.revenueSatang / report.totals.revenueSatang) * 100)}%`
			: '—';
</script>

<svelte:head>
	<title>{m.shop_mkt_title()} — {adminBrand()}</title>
</svelte:head>

{#snippet keyCell(r: Row)}
	{#if r.key === null}
		<span class="text-muted-foreground">
			{report.by === 'discount' ? m.shop_mkt_no_code() : m.shop_mkt_not_tracked()}
		</span>
	{:else if report.by === 'channel'}
		<span class="font-medium">{CHANNEL_LABELS[r.key]?.() ?? r.key}</span>
	{:else}
		<span class="font-mono type-help">{r.key}</span>
	{/if}
{/snippet}
{#snippet mediumCell(r: Row)}<span class="font-mono type-help">{r.medium ?? '—'}</span>{/snippet}
{#snippet ordersCell(r: Row)}{r.orders}{/snippet}
{#snippet revenueCell(r: Row)}{money(r.revenueSatang)}{/snippet}
{#snippet aovCell(r: Row)}{money(r.aovSatang)}{/snippet}
{#snippet netCell(r: Row)}{money(r.netSatang)}{/snippet}
{#snippet shareCell(r: Row)}{share(r)}{/snippet}

<!-- Phones: the stacked row names every figure ("ออเดอร์ 9"), instead
     of a line of bare numbers. -->
{#snippet mobileRow(r: Row)}
	<div class="flex items-baseline justify-between gap-3">
		<div class="type-body min-w-0">{@render keyCell(r)}</div>
		<div class="type-body shrink-0 font-medium tabular-nums">{money(r.revenueSatang)}</div>
	</div>
	<dl class="type-help ink-subdued mt-1 flex flex-wrap gap-x-3 gap-y-1">
		{#if report.by === 'source'}
			<div class="flex gap-1"><dt>{m.shop_mkt_col_medium()}</dt><dd class="text-foreground">{r.medium ?? '—'}</dd></div>
		{/if}
		<div class="flex gap-1"><dt>{m.shop_report_col_orders()}</dt><dd class="text-foreground tabular-nums">{r.orders}</dd></div>
		<div class="flex gap-1"><dt>{m.shop_mkt_col_aov()}</dt><dd class="text-foreground tabular-nums">{money(r.aovSatang)}</dd></div>
		<div class="flex gap-1"><dt>{m.shop_mkt_col_share()}</dt><dd class="text-foreground tabular-nums">{share(r)}</dd></div>
	</dl>
{/snippet}

{#snippet rangeForm()}
	<form method="GET" class="grid w-full grid-cols-1 items-end gap-3 sm:flex sm:flex-wrap">
		{#if report.by !== 'channel'}<input type="hidden" name="by" value={report.by} />{/if}
		<FormField label={m.shop_report_from()} class="sm:w-44">
			{#snippet control(a)}
				<TextInput id={a.id} name="from" type="date" value={report.from} />
			{/snippet}
		</FormField>
		<FormField label={m.shop_report_to()} class="sm:w-44">
			{#snippet control(a)}
				<TextInput id={a.id} name="to" type="date" value={report.to} />
			{/snippet}
		</FormField>
		{#if report.by !== 'discount'}
			<FormField label={m.shop_mkt_model()} class="sm:w-48">
				{#snippet control(a)}
					<Select id={a.id} name="model" value={report.model}>
						<option value="last">{m.shop_mkt_model_last()}</option>
						<option value="first">{m.shop_mkt_model_first()}</option>
					</Select>
				{/snippet}
			</FormField>
		{:else}
			<input type="hidden" name="model" value={report.model} />
		{/if}
		<Button type="submit" variant="secondary">{m.shop_report_apply()}</Button>
	</form>
{/snippet}

<Page
	width="wide"
	title={m.shop_mkt_title()}
	description={m.shop_mkt_description()}
	secondaryActions={[{ label: m.shop_report_export_csv(), href: csvHref, icon: Download }]}
>
	<div class="space-y-[var(--admin-space-section)]">
		<div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
			<StatCard lead label={m.shop_mkt_col_revenue()} value={money(report.totals.revenueSatang)} />
			<StatCard label={m.shop_report_col_orders()} value={report.totals.orders} />
			<StatCard label={m.shop_mkt_col_aov()} value={money(report.totals.aovSatang)} />
			<StatCard
				label={m.shop_mkt_tracked()}
				value={report.totals.orders > 0
					? `${Math.round((report.totals.attributedOrders / report.totals.orders) * 100)}%`
					: null}
				hint={m.shop_mkt_tracked_hint({
					tracked: report.totals.attributedOrders,
					orders: report.totals.orders
				})}
			/>
		</div>

		<IndexTable
			caption={m.shop_mkt_title()}
			{columns}
			rows={report.rows}
			getKey={(r) => `${r.key ?? ''}|${r.medium ?? ''}`}
			{views}
			viewParam="by"
			search={false}
			toolbarExtra={rangeForm}
			{mobileRow}
		>
			{#snippet empty()}
				<EmptyState class="border-0" title={m.shop_mkt_empty()} />
			{/snippet}
		</IndexTable>

		<p class="type-help ink-subdued">{m.shop_mkt_note()}</p>
	</div>
</Page>
