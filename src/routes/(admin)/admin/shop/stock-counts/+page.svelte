<script lang="ts">
	/**
	 * Stock counts (#368, part 5): pick a location and what to count,
	 * enter what is on the shelf (on a phone is fine), review the
	 * differences, then apply. Read-only while Tonbab owns stock.
	 */
	import { resolve } from '$app/paths';
	import { deserialize } from '$app/forms';
	import { ArrowLeftRight, ClipboardCheck, PackagePlus, Plus } from '@lucide/svelte';
	import { Badge, Banner, Button, FormField, Select, Textarea } from '$lib/components/admin/kit';
	import { Page, IndexTable, EmptyState, ResourcePicker, type Column, type Filter, type IndexView, type PickerItem } from '$lib/components/admin';
	import Modal from '$lib/components/admin/Modal.svelte';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDate, formatNumber } from '$lib/i18n/format';
	import { locationLabel } from '../inventory/labels';
	import { countStatus, stockOpsError } from '../transfers/labels';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type Row = PageData['rows'][number];

	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const readOnly = $derived(Boolean(data.stockOwner));
	const href = (r: Row) => resolve('/(admin)/admin/shop/stock-counts/[id]', { id: r.id });
	const where = (r: Row) => locationLabel({ id: r.locationId, name: r.locationName });

	const views = $derived<IndexView[]>([
		{ label: m.po_view_all(), value: '', count: data.counts[''] ?? 0 },
		{ label: m.sc_status_draft(), value: 'draft', count: data.counts.draft ?? 0 },
		{ label: m.sc_status_applied(), value: 'applied', count: data.counts.applied ?? 0 },
		{ label: m.sc_status_cancelled(), value: 'cancelled', count: data.counts.cancelled ?? 0 }
	]);

	const filters = $derived<Filter[]>(
		data.locations.length > 1
			? [{ param: 'location', label: m.inv_filter_location(), options: data.locations.map((l) => ({ value: l.id, label: locationLabel(l) })) }]
			: []
	);

	const columns: Column<Row>[] = [
		{ key: 'number', header: m.po_col_number(), cell: numberCell },
		{ key: 'location', header: m.inv_location(), cell: locationCell, class: 'w-full max-w-0' },
		{ key: 'status', header: m.po_col_status(), cell: statusCell },
		{ key: 'counted', header: m.sc_col_counted(), align: 'right', numeric: true, cell: countedCell, priority: 2 },
		{ key: 'date', header: m.tr_col_date(), cell: dateCell, priority: 3 }
	];

	function scopeText(r: Row): string {
		if (r.scope.kind === 'vendor') return m.sc_scope_vendor_of({ vendor: r.scope.vendor });
		if (r.scope.kind === 'variants') return m.sc_scope_picked_of({ count: n(r.scope.variantIds.length) });
		return m.sc_scope_all();
	}

	// ── Start a count ────────────────────────────────────────────────
	let startOpen = $state(false);
	let locationId = $state('');
	let kind = $state<'all' | 'vendor' | 'variants'>('all');
	let vendor = $state('');
	let picked = $state<string[]>([]);
	let notes = $state('');
	let pickerOpen = $state(false);
	let starting = $state(false);
	let startError = $state<string | null>(null);

	function openStart() {
		locationId = data.locations.find((l) => l.isDefault)?.id ?? data.locations[0]?.id ?? '';
		kind = 'all';
		vendor = data.vendors[0] ?? '';
		picked = [];
		notes = '';
		startError = null;
		startOpen = true;
	}

	const pickerItems = $derived<PickerItem[]>(
		data.variants.map((v) => ({
			id: v.id,
			title: v.title,
			subtitle: v.sku ?? undefined,
			thumbnailUrl: v.imageMediaId ? `/api/media/${v.imageMediaId}` : undefined,
			keywords: [v.vendor ?? '', v.sku ?? ''].filter(Boolean)
		}))
	);

	async function submitStart(e: SubmitEvent) {
		e.preventDefault();
		if (starting) return;
		if (kind === 'variants' && picked.length === 0) {
			startError = m.sc_err_pick_items();
			return;
		}
		starting = true;
		startError = null;
		try {
			const body = new FormData();
			body.set('locationId', locationId);
			body.set('kind', kind);
			body.set('vendor', vendor);
			body.set('variantIds', JSON.stringify(picked));
			body.set('notes', notes);
			const res = await fetch('?/start', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
			const result = deserialize(await res.text());
			if (result.type === 'redirect') {
				window.location.assign(result.location);
				return;
			}
			startError = stockOpsError(result.type === 'failure' ? result.data?.error : null, data.stockOwner);
		} catch {
			startError = m.admin_toast_error();
		} finally {
			starting = false;
		}
	}
</script>

{#snippet emptyAction()}
	<Button onclick={openStart}>
		<Plus aria-hidden="true" />
		{m.sc_start()}
	</Button>
{/snippet}

{#snippet numberCell(r: Row)}
	<a class="whitespace-nowrap font-medium underline-offset-2 hover:underline" href={href(r)}>{r.number}</a>
{/snippet}

{#snippet locationCell(r: Row)}
	<span class="block truncate">{where(r)}</span>
	<span class="block truncate type-caption text-muted-foreground">{scopeText(r)}</span>
{/snippet}

{#snippet statusBadge(status: string)}
	<Badge {status} label={countStatus(status).label} tone={countStatus(status).tone} progress={countStatus(status).progress} />
{/snippet}

{#snippet statusCell(r: Row)}
	{@render statusBadge(r.status)}
{/snippet}

{#snippet countedCell(r: Row)}
	<span class="whitespace-nowrap tabular-nums">{m.po_received_of({ received: n(r.countedCount), ordered: n(r.lineCount) })}</span>
{/snippet}

{#snippet dateCell(r: Row)}
	<span class="whitespace-nowrap text-muted-foreground">{formatDate(r.appliedAt ?? r.createdAt, locale)}</span>
{/snippet}

{#snippet mobileCard(r: Row)}
	<span class="flex items-center justify-between gap-2">
		<span class="type-body font-semibold">{r.number}</span>
		{@render statusBadge(r.status)}
	</span>
	<span class="block truncate type-caption text-muted-foreground">{where(r)} · {scopeText(r)}</span>
	<span class="mt-1 flex flex-wrap gap-x-3 type-caption">
		<span>{m.sc_counted_of({ counted: n(r.countedCount), total: n(r.lineCount) })}</span>
		<span class="text-muted-foreground">{formatDate(r.appliedAt ?? r.createdAt, locale)}</span>
	</span>
{/snippet}

<svelte:head>
	<title>{m.sc_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.sc_title()}
	description={m.sc_intro()}
	width="wide"
	backHref={resolve('/(admin)/admin/shop/inventory')}
	backLabel={m.inv_title()}
	primaryAction={readOnly ? undefined : { label: m.sc_start(), icon: Plus, onSelect: openStart }}
	secondaryActions={[{ label: m.tr_title(), icon: ArrowLeftRight, href: resolve('/(admin)/admin/shop/transfers') }]}
>
	{#if data.stockOwner}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.tr_managed_banner({ app: data.stockOwner })}</Banner>
		</div>
	{/if}

	<IndexTable
		caption={m.sc_title()}
		{columns}
		rows={data.rows}
		getKey={(r) => r.id}
		rowHref={href}
		rowLabel={(r) => r.number}
		mobileRow={mobileCard}
		{views}
		savedViews={data.savedViews}
		savedViewResource="stock-counts"
		searchPlaceholder={m.sc_search()}
		{filters}
		page={data.page}
		pageSize={data.pageSize}
		total={data.total}
	>
		{#snippet empty()}
			<EmptyState icon={ClipboardCheck} title={m.sc_empty()} description={m.sc_empty_help()} action={readOnly ? undefined : emptyAction} />
		{/snippet}
	</IndexTable>
</Page>

<Modal bind:open={startOpen} title={m.sc_start()} description={m.sc_start_help()}>
	<form id="count-start" class="space-y-4" onsubmit={submitStart} novalidate>
		{#if startError}
			<Banner tone="critical">{startError}</Banner>
		{/if}
		{#if data.locations.length > 1}
			<FormField label={m.inv_location()}>
				{#snippet control(a)}
					<Select id={a.id} aria-describedby={a.describedBy} bind:value={locationId}>
						{#each data.locations as l (l.id)}
							<option value={l.id}>{locationLabel(l)}</option>
						{/each}
					</Select>
				{/snippet}
			</FormField>
		{/if}
		<fieldset class="space-y-2">
			<legend class="type-label mb-1">{m.sc_scope()}</legend>
			{#each [['all', m.sc_scope_all(), m.sc_scope_all_help()], ['vendor', m.sc_scope_vendor(), m.sc_scope_vendor_help()], ['variants', m.sc_scope_picked(), m.sc_scope_picked_help()]] as [value, label, help] (value)}
				{#if value !== 'vendor' || data.vendors.length}
					<label
						class="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-[:checked]:border-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
					>
						<input class="mt-1" type="radio" name="kind" {value} bind:group={kind} />
						<span>
							<span class="type-label block">{label}</span>
							<span class="type-help block text-muted-foreground">{help}</span>
						</span>
					</label>
				{/if}
			{/each}
		</fieldset>
		{#if kind === 'vendor'}
			<FormField label={m.shop_admin_vendor()}>
				{#snippet control(a)}
					<Select id={a.id} aria-describedby={a.describedBy} bind:value={vendor}>
						{#each data.vendors as v (v)}
							<option value={v}>{v}</option>
						{/each}
					</Select>
				{/snippet}
			</FormField>
		{:else if kind === 'variants'}
			<div class="flex flex-wrap items-center gap-3">
				<Button type="button" variant="outline" size="sm" onclick={() => (pickerOpen = true)}>
					<PackagePlus aria-hidden="true" />
					{m.po_add_products()}
				</Button>
				<span class="type-body text-muted-foreground">{m.sc_picked_count({ count: n(picked.length) })}</span>
			</div>
		{/if}
		<FormField label={m.po_notes()} optional>
			{#snippet control(a)}
				<Textarea id={a.id} aria-describedby={a.describedBy} rows={2} maxlength={2000} bind:value={notes} />
			{/snippet}
		</FormField>
	</form>
	{#snippet footer()}
		<Button variant="outline" onclick={() => (startOpen = false)}>{m.admin_cancel()}</Button>
		<Button type="submit" form="count-start" disabled={starting}>{m.sc_start_button()}</Button>
	{/snippet}
</Modal>

<ResourcePicker bind:open={pickerOpen} title={m.po_add_products()} items={pickerItems} selected={picked} confirmLabel={m.shop_prod_done()} onConfirm={(ids) => (picked = ids)} />
