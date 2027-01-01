<script lang="ts">
	/**
	 * Purchase orders (#368, part 4): what you ordered from suppliers and
	 * how much has arrived. Open orders count as Incoming on the Inventory
	 * page. Read-only while Tonbab owns stock.
	 */
	import { resolve } from '$app/paths';
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { Calculator, ClipboardList, Plus, Truck } from '@lucide/svelte';
	import { Badge, Banner, Button } from '$lib/components/admin/kit';
	import { Page, IndexTable, EmptyState, toast, type Column, type Filter, type IndexView } from '$lib/components/admin';
	import Modal from '$lib/components/admin/Modal.svelte';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDate, formatMoney, formatNumber } from '$lib/i18n/format';
	import { poStatus, purchasingError } from './labels';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type Row = PageData['rows'][number];

	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const readOnly = $derived(Boolean(data.stockOwner));
	const href = (r: Row) => resolve('/(admin)/admin/shop/purchase-orders/[id]', { id: r.id });

	const views = $derived<IndexView[]>([
		{ label: m.po_view_all(), value: '', count: data.counts[''] ?? 0 },
		{ label: m.po_view_open(), value: 'open', count: data.counts.open ?? 0 },
		{ label: m.po_status_draft(), value: 'draft', count: data.counts.draft ?? 0 },
		{ label: m.po_status_ordered(), value: 'ordered', count: data.counts.ordered ?? 0 },
		{ label: m.po_status_partial(), value: 'partial', count: data.counts.partial ?? 0 },
		{ label: m.po_status_received(), value: 'received', count: data.counts.received ?? 0 }
	]);

	const filters = $derived<Filter[]>(
		data.suppliers.length
			? [
					{
						param: 'supplier',
						label: m.po_col_supplier(),
						options: data.suppliers.map((s) => ({ value: s.id, label: s.name }))
					}
				]
			: []
	);

	const columns: Column<Row>[] = [
		{ key: 'number', header: m.po_col_number(), cell: numberCell },
		{ key: 'supplier', header: m.po_col_supplier(), cell: supplierCell, class: 'w-full max-w-0' },
		{ key: 'status', header: m.po_col_status(), cell: statusCell },
		{ key: 'received', header: m.po_col_received(), align: 'right', numeric: true, cell: receivedCell, priority: 2 },
		{ key: 'expected', header: m.po_col_expected(), cell: expectedCell, priority: 3 },
		{ key: 'total', header: m.po_col_total(), align: 'right', numeric: true, cell: totalCell, priority: 2 }
	];

	// ── Cost method (store setting) ─────────────────────────────────
	let costOpen = $state(false);
	let method = $state<'average' | 'last'>('average');
	let savingCost = $state(false);
	function openCost() {
		method = data.costMethod;
		costOpen = true;
	}
	async function saveCost(e: SubmitEvent) {
		e.preventDefault();
		if (savingCost) return;
		savingCost = true;
		try {
			const body = new FormData();
			body.set('method', method);
			const res = await fetch('?/costMethod', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
			const result = deserialize(await res.text());
			if (result.type !== 'success') {
				toast.error(purchasingError(result.type === 'failure' ? result.data?.error : null, data.stockOwner));
				return;
			}
			costOpen = false;
			toast.success(m.po_cost_saved());
			await invalidateAll();
		} finally {
			savingCost = false;
		}
	}
</script>

{#snippet emptyAction()}
	<Button href={resolve('/(admin)/admin/shop/purchase-orders/new')}>
		<Plus aria-hidden="true" />
		{m.po_create()}
	</Button>
{/snippet}

{#snippet numberCell(r: Row)}
	<a class="whitespace-nowrap font-medium underline-offset-2 hover:underline" href={href(r)}>{r.number}</a>
{/snippet}

{#snippet supplierCell(r: Row)}
	<span class="block truncate">{r.supplierName ?? m.po_no_supplier()}</span>
	{#if r.reference}
		<span class="block truncate type-caption text-muted-foreground">{m.po_reference_short({ ref: r.reference })}</span>
	{/if}
{/snippet}

{#snippet statusCell(r: Row)}
	{@render statusBadge(r.status)}
{/snippet}

{#snippet statusBadge(status: string)}
	<Badge {status} label={poStatus(status).label} tone={poStatus(status).tone} progress={poStatus(status).progress} />
{/snippet}

{#snippet receivedCell(r: Row)}
	<span class="whitespace-nowrap tabular-nums">{m.po_received_of({ received: n(r.unitsReceived), ordered: n(r.unitsOrdered) })}</span>
{/snippet}

{#snippet expectedCell(r: Row)}
	<span class="whitespace-nowrap text-muted-foreground">{r.expectedAt ? formatDate(r.expectedAt, locale) : '—'}</span>
{/snippet}

{#snippet totalCell(r: Row)}
	<span class="whitespace-nowrap tabular-nums">{r.totalSatang ? formatMoney(r.totalSatang, locale) : '—'}</span>
{/snippet}

{#snippet mobileCard(r: Row)}
	<span class="flex items-center justify-between gap-2">
		<span class="type-body font-semibold">{r.number}</span>
		{@render statusBadge(r.status)}
	</span>
	<span class="block truncate type-caption text-muted-foreground">{r.supplierName ?? m.po_no_supplier()}</span>
	<span class="mt-1 flex flex-wrap gap-x-3 type-caption">
		<span>{m.po_received_of({ received: n(r.unitsReceived), ordered: n(r.unitsOrdered) })}</span>
		{#if r.expectedAt}<span class="text-muted-foreground">{m.po_expected_on({ date: formatDate(r.expectedAt, locale) })}</span>{/if}
		{#if r.totalSatang}<span class="text-muted-foreground">{formatMoney(r.totalSatang, locale)}</span>{/if}
	</span>
{/snippet}

<svelte:head>
	<title>{m.po_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.po_title()}
	description={m.po_intro()}
	width="wide"
	backHref={resolve('/(admin)/admin/shop/inventory')}
	backLabel={m.inv_title()}
	primaryAction={readOnly ? undefined : { label: m.po_create(), icon: Plus, href: resolve('/(admin)/admin/shop/purchase-orders/new') }}
	secondaryActions={[
		{ label: m.sup_title(), icon: Truck, href: resolve('/(admin)/admin/shop/suppliers') },
		...(readOnly ? [] : [{ label: m.po_cost_title(), icon: Calculator, onSelect: openCost }])
	]}
>
	{#if data.stockOwner}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.po_managed_banner({ app: data.stockOwner })}</Banner>
		</div>
	{/if}

	<IndexTable
		caption={m.po_title()}
		{columns}
		rows={data.rows}
		getKey={(r) => r.id}
		rowHref={href}
		rowLabel={(r) => r.number}
		mobileRow={mobileCard}
		{views}
		savedViews={data.savedViews}
		savedViewResource="purchase-orders"
		searchPlaceholder={m.po_search()}
		{filters}
		page={data.page}
		pageSize={data.pageSize}
		total={data.total}
	>
		{#snippet empty()}
			<EmptyState icon={ClipboardList} title={m.po_empty()} description={m.po_empty_help()} action={readOnly ? undefined : emptyAction} />
		{/snippet}
	</IndexTable>
</Page>

<Modal bind:open={costOpen} title={m.po_cost_title()}>
	<form id="cost-method" class="space-y-3" onsubmit={saveCost}>
		<p class="type-body text-muted-foreground">{m.po_cost_help()}</p>
		<fieldset class="space-y-2">
			<legend class="sr-only">{m.po_cost_title()}</legend>
			{#each [['average', m.po_cost_average(), m.po_cost_average_help()], ['last', m.po_cost_last(), m.po_cost_last_help()]] as [value, label, help] (value)}
				<label
					class="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-[:checked]:border-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
				>
					<input class="mt-1" type="radio" name="method" {value} bind:group={method} />
					<span>
						<span class="type-label block">{label}</span>
						<span class="type-help block text-muted-foreground">{help}</span>
					</span>
				</label>
			{/each}
		</fieldset>
	</form>
	{#snippet footer()}
		<Button variant="outline" onclick={() => (costOpen = false)}>{m.admin_cancel()}</Button>
		<Button type="submit" form="cost-method" disabled={savingCost}>{m.po_save()}</Button>
	{/snippet}
</Modal>
