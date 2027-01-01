<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { ArrowLeftRight, BellRing, Boxes, ClipboardCheck, ClipboardList, Download, FileUp, History, Pencil, SlidersHorizontal } from '@lucide/svelte';
	import {
		Banner,
		Button,
		FormField,
		Select,
		StatCard,
		TextInput,
		Textarea
	} from '$lib/components/admin/kit';
	import {
		Page,
		IndexTable,
		EmptyState,
		ActionMenu,
		Thumbnail,
		toast,
		type Column,
		type Filter,
		type MenuAction
	} from '$lib/components/admin';
	import Modal from '$lib/components/admin/Modal.svelte';
	import * as Sheet from '$lib/components/ui/sheet';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatNumber } from '$lib/i18n/format';
	import { reasonLabel, historyRefLink, locationLabel } from './labels';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Row = PageData['rows'][number];
	type Reason = PageData['reasons'][number];

	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const rowName = (r: Row) => (r.variantTitle ? `${r.productTitle} · ${r.variantTitle}` : r.productTitle);
	const productHref = (r: Row) => resolve('/(admin)/admin/shop/products/[id]', { id: r.productId });
	const imageSrc = (r: Row) => (r.imageMediaId ? `/api/media/${r.imageMediaId}` : null);
	const exportHref = $derived(
		`${resolve('/(admin)/admin/shop/inventory/export.csv')}${typeof window === 'undefined' ? '' : window.location.search}`
	);

	// ── Purchase orders (#368 part 4) ───────────────────────────────
	/** Query for /new: lines prefilled, one location when they all share it. */
	function poQuery(lines: Array<{ variantId: string; locationId: string; qty: number }>): string {
		const parts: string[] = [];
		const ids: string[] = [];
		for (const l of lines) {
			if (ids.includes(l.variantId)) continue;
			ids.push(l.variantId);
			parts.push(`${l.variantId}:${l.qty}`);
		}
		const locations = [...new Set(lines.map((l) => l.locationId))];
		const location = locations.length === 1 ? `&location=${encodeURIComponent(locations[0])}` : '';
		return `lines=${encodeURIComponent(parts.join(','))}${location}`;
	}
	function createPoForSelection() {
		const rows = data.rows.filter((r) => selected.includes(r.key));
		const q = poQuery(rows.map((r) => ({ variantId: r.variantId, locationId: r.locationId, qty: 1 })));
		// resolve() builds the path; only the query string is appended.
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		goto(`${resolve('/(admin)/admin/shop/purchase-orders/new')}?${q}`);
	}

	/** The reorder point that applies: the variant's own, or the store line. */
	const pointOf = (r: Row) => r.reorderPoint ?? data.lowStockThreshold;
	function availableTone(r: Row): string {
		if (r.available <= 0) return 'text-[color:var(--admin-critical-text)]';
		// Low is judged on the variant as a whole (every location).
		if (r.variantAvailable <= pointOf(r)) return 'text-[color:var(--admin-attention-text)]';
		return '';
	}

	const filters = $derived<Filter[]>([
		{
			param: 'stock',
			label: m.shop_prod_filter_stock(),
			options: [
				{ value: 'low', label: m.shop_prod_stock_low_filter() },
				{ value: 'out', label: m.shop_prod_stock_out() }
			]
		},
		...(data.vendors.length
			? [
					{
						param: 'vendor',
						label: m.shop_admin_vendor(),
						options: data.vendors.map((v) => ({ value: v, label: v }))
					}
				]
			: []),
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

	// ── Selection ───────────────────────────────────────────────────
	let selected = $state<string[]>([]);
	$effect(() => {
		const visible = new Set(data.rows.filter((r) => !r.managed).map((r) => r.key));
		const kept = selected.filter((k) => visible.has(k));
		if (kept.length !== selected.length) selected = kept;
	});

	// ── Adjust dialog (one row or the selection) ────────────────────
	let adjustOpen = $state(false);
	let target = $state<Row | null>(null);
	let bulkKeys = $state<string[]>([]);
	let mode = $state<'delta' | 'set'>('delta');
	let qty = $state('');
	let reason = $state<Reason>('adjust_received');
	let note = $state('');
	let adjustError = $state<string | null>(null);
	// Moving stock into another location starts a level there.
	let adjustLocation = $state('');
	let saving = $state(false);

	function openAdjust(r: Row | null) {
		target = r;
		bulkKeys = r ? [] : [...selected];
		mode = 'delta';
		qty = '';
		reason = 'adjust_received';
		note = '';
		adjustLocation = r?.locationId ?? '';
		adjustError = null;
		adjustOpen = true;
	}

	const preview = $derived.by(() => {
		if (!target || adjustLocation !== target.locationId) return null;
		const q = Number(qty);
		if (qty.trim() === '' || !Number.isInteger(q)) return null;
		const to = mode === 'set' ? q : target.onHand + q;
		return m.inv_preview({ from: n(target.onHand), to: n(to) });
	});

	const ERRORS: Record<string, () => string> = {
		bad_qty: m.inv_err_bad_qty,
		bad_reason: m.inv_err_bad_reason,
		not_found: m.inv_err_not_found,
		managed: () => m.inv_err_managed({ app: data.stockOwner ?? 'Tonbab' }),
		below_zero: m.inv_err_below_zero,
		bad_location: m.inv_err_bad_location
	};
	const errorText = (code: unknown) => (ERRORS[String(code)] ?? m.admin_toast_error)();

	async function post(action: string, fields: Record<string, string | string[]>) {
		const body = new FormData();
		for (const [k, v] of Object.entries(fields)) {
			for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
		}
		const res = await fetch(action, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
		return deserialize(await res.text());
	}

	async function submitAdjust(e: SubmitEvent) {
		e.preventDefault();
		if (saving) return;
		saving = true;
		adjustError = null;
		try {
			const common = { mode, qty: qty.trim(), reason, note };
			const result = target
				? await post('?/adjust', {
						...common,
						variantId: target.variantId,
						locationId: adjustLocation || target.locationId
					})
				: await post('?/bulk', { ...common, ids: bulkKeys });
			if (result.type === 'failure') {
				adjustError = errorText(result.data?.error);
				return;
			}
			if (result.type !== 'success') {
				adjustError = m.admin_toast_error();
				return;
			}
			adjustOpen = false;
			if (target) {
				toast.success(m.inv_saved());
			} else {
				const d = result.data as { updated: number; failed: number };
				selected = [];
				toast.success(m.inv_bulk_done({ updated: n(d.updated), failed: n(d.failed) }));
			}
			await invalidateAll();
		} catch {
			adjustError = m.admin_toast_error();
		} finally {
			saving = false;
		}
	}

	// ── Reorder point dialog (one row or the selection) ─────────────
	let reorderOpen = $state(false);
	let reorderTarget = $state<Row | null>(null);
	let reorderKeys = $state<string[]>([]);
	let reorderPoint = $state('');
	let reorderQty = $state('');
	let reorderClear = $state(false);
	let reorderError = $state<string | null>(null);
	let reorderSaving = $state(false);

	function openReorder(r: Row | null) {
		reorderTarget = r;
		reorderKeys = r ? [] : [...selected];
		reorderPoint = r?.reorderPoint != null ? String(r.reorderPoint) : '';
		reorderQty = r?.reorderQty != null ? String(r.reorderQty) : '';
		reorderClear = false;
		reorderError = null;
		reorderOpen = true;
	}

	const REORDER_ERRORS: Record<string, () => string> = {
		bad_reorder: m.inv_reorder_err_bad,
		managed: () => m.inv_err_managed({ app: data.stockOwner ?? 'Tonbab' }),
		not_found: m.inv_err_not_found
	};

	async function submitReorder(e: SubmitEvent) {
		e.preventDefault();
		if (reorderSaving) return;
		reorderSaving = true;
		reorderError = null;
		try {
			const fields: Record<string, string | string[]> = {
				reorderPoint: reorderPoint.trim(),
				reorderQty: reorderQty.trim()
			};
			if (reorderTarget) fields.variantId = reorderTarget.variantId;
			else {
				fields.ids = reorderKeys;
				if (reorderClear) fields.clear = 'on';
			}
			const result = await post('?/reorder', fields);
			if (result.type === 'failure') {
				reorderError = (REORDER_ERRORS[String(result.data?.error)] ?? m.admin_toast_error)();
				return;
			}
			if (result.type !== 'success') {
				reorderError = m.admin_toast_error();
				return;
			}
			reorderOpen = false;
			if (reorderTarget) toast.success(m.inv_reorder_saved());
			else {
				const d = result.data as { updated: number; failed: number };
				selected = [];
				toast.success(m.inv_bulk_done({ updated: n(d.updated), failed: n(d.failed) }));
			}
			await invalidateAll();
		} catch {
			reorderError = m.admin_toast_error();
		} finally {
			reorderSaving = false;
		}
	}

	// ── History drawer ──────────────────────────────────────────────
	type HistoryRow = {
		id: string;
		delta: number;
		balance: number;
		reason: string;
		refType: string | null;
		refId: string | null;
		refLabel: string | null;
		note: string | null;
		actorName: string | null;
		createdAt: string;
	};
	let historyOpen = $state(false);
	let historyFor = $state<Row | null>(null);
	let history = $state<HistoryRow[] | null>(null);
	let historyFailed = $state(false);
	const HISTORY_LIMIT = 100;

	async function openHistory(r: Row) {
		historyFor = r;
		history = null;
		historyFailed = false;
		historyOpen = true;
		try {
			const qs = new URLSearchParams({ variant: r.variantId, location: r.locationId });
			const res = await fetch(`${resolve('/(admin)/admin/shop/inventory/history')}?${qs}`);
			if (!res.ok) throw new Error(String(res.status));
			history = ((await res.json()) as { rows: HistoryRow[] }).rows;
		} catch {
			historyFailed = true;
		}
	}

	const when = (iso: string) =>
		new Intl.DateTimeFormat(locale === 'th' ? 'th-TH' : 'en-GB', {
			dateStyle: 'medium',
			timeStyle: 'short',
			timeZone: 'Asia/Bangkok'
		}).format(new Date(iso));
	const signed = (d: number) => (d > 0 ? `+${n(d)}` : n(d));

	function rowActions(r: Row): MenuAction[] {
		const items: MenuAction[] = [];
		if (!r.managed) {
			items.push(
				{ label: m.inv_adjust(), icon: SlidersHorizontal, onSelect: () => openAdjust(r) },
				{ label: m.inv_reorder_edit(), icon: BellRing, onSelect: () => openReorder(r) }
			);
		}
		items.push(
			{ label: m.inv_history(), icon: History, onSelect: () => openHistory(r) },
			{ label: m.shop_prod_edit(), icon: Pencil, href: productHref(r) }
		);
		return items;
	}

	const columns: Column<Row>[] = [
		{ key: 'product', header: m.inv_col_product(), sortable: true, cell: productCell, class: 'w-full max-w-0' },
		{ key: 'sku', header: m.inv_col_sku(), sortable: true, cell: skuCell, priority: 3 },
		{ key: 'committed', header: m.inv_col_committed(), align: 'right', numeric: true, sortable: true, cell: committedCell, priority: 2 },
		{ key: 'available', header: m.inv_col_available(), align: 'right', numeric: true, sortable: true, cell: availableCell },
		{ key: 'on_hand', header: m.inv_col_on_hand(), align: 'right', numeric: true, sortable: true, cell: onHandCell },
		{ key: 'incoming', header: m.inv_col_incoming(), align: 'right', numeric: true, sortable: true, cell: incomingCell, priority: 2 },
		{ key: 'reorder_point', header: m.inv_col_reorder(), align: 'right', numeric: true, sortable: true, cell: reorderCell, priority: 3 },
		{
			key: 'actions',
			header: m.inv_col_actions(),
			align: 'right',
			cell: actionsCell,
			mobile: 'hidden',
			class: '[&:is(th)]:[font-size:0]'
		}
	];
</script>

{#snippet thumb(r: Row)}
	<Thumbnail src={imageSrc(r)} />
{/snippet}

{#snippet productCell(r: Row)}
	<span class="block max-w-[24rem] truncate">{r.productTitle}</span>
	<span class="block max-w-[24rem] truncate type-caption font-normal text-muted-foreground">
		{#if r.variantTitle}{r.variantTitle}{/if}
		{#if data.locations.length > 1}{#if r.variantTitle}<span aria-hidden="true" class="mx-1">·</span>{/if}{locationLabel({ id: r.locationId, name: r.locationName })}{/if}
		{#if r.managed}
			<span class="ml-1 text-[color:var(--admin-attention-text)]">{m.inv_managed_badge({ app: data.stockOwner ?? 'Tonbab' })}</span>
		{/if}
	</span>
{/snippet}

{#snippet skuCell(r: Row)}
	<span class="whitespace-nowrap text-muted-foreground">{r.sku ?? '—'}</span>
{/snippet}

{#snippet committedCell(r: Row)}
	<span class="whitespace-nowrap text-muted-foreground" title={m.inv_committed_help()}>{n(r.reserved)}</span>
{/snippet}

{#snippet availableCell(r: Row)}
	<span class="whitespace-nowrap font-medium {availableTone(r)}">{n(r.available)}</span>
{/snippet}

{#snippet onHandCell(r: Row)}
	{#if r.managed}
		<span class="whitespace-nowrap">{n(r.onHand)}</span>
	{:else}
		<!-- Inline edit: the count itself opens the adjust dialog. -->
		<button
			type="button"
			class="inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-md border border-border px-2 tabular-nums hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
			aria-label={m.inv_adjust_row({ name: rowName(r) })}
			onclick={(e) => {
				e.stopPropagation();
				openAdjust(r);
			}}
		>
			{n(r.onHand)}
			<Pencil class="size-3.5 text-muted-foreground" aria-hidden="true" />
		</button>
	{/if}
{/snippet}

{#snippet incomingCell(r: Row)}
	<span class="whitespace-nowrap {r.incoming > 0 ? '' : 'text-muted-foreground'}" title={m.inv_incoming_help()}>{n(r.incoming)}</span>
{/snippet}

{#snippet reorderCell(r: Row)}
	{@const label = r.reorderPoint == null ? m.inv_reorder_default({ count: n(data.lowStockThreshold) }) : n(r.reorderPoint)}
	{#if r.managed}
		<span class="whitespace-nowrap {r.reorderPoint == null ? 'text-muted-foreground' : ''}">{label}</span>
	{:else}
		<button
			type="button"
			class="inline-flex min-h-8 items-center gap-1 whitespace-nowrap rounded-md px-2 tabular-nums hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring {r.reorderPoint ==
			null
				? 'text-muted-foreground'
				: ''}"
			aria-label={m.inv_reorder_for({ name: rowName(r) })}
			title={r.reorderQty != null ? m.inv_reorder_qty_short({ count: n(r.reorderQty) }) : undefined}
			onclick={(e) => {
				e.stopPropagation();
				openReorder(r);
			}}
		>
			{label}
			{#if r.reorderQty != null}<span class="type-caption text-muted-foreground">· {m.inv_reorder_qty_short({ count: n(r.reorderQty) })}</span>{/if}
		</button>
	{/if}
{/snippet}

{#snippet actionsCell(r: Row)}
	<ActionMenu items={rowActions(r)} label={m.admin_row_actions({ name: rowName(r) })} iconOnly variant="ghost" size="sm" />
{/snippet}

{#snippet mobileCard(r: Row)}
	<!-- Phone card, like the products list: name, then the numbers, then actions. -->
	<span class="block truncate type-body font-semibold">{r.productTitle}</span>
	{#if r.variantTitle || r.sku}
		<span class="block truncate type-caption text-muted-foreground">
			{r.variantTitle ?? ''}{#if r.variantTitle && r.sku}<span aria-hidden="true" class="mx-1">·</span>{/if}{r.sku ?? ''}
		</span>
	{/if}
	<span class="mt-1 flex flex-wrap gap-x-3 type-caption">
		<span class="font-medium {availableTone(r)}">{m.inv_col_available()} {n(r.available)}</span>
		<span class="text-muted-foreground">{m.inv_col_on_hand()} {n(r.onHand)}</span>
		<span class="text-muted-foreground">{m.inv_col_committed()} {n(r.reserved)}</span>
		{#if r.incoming > 0}<span class="text-muted-foreground">{m.inv_col_incoming()} {n(r.incoming)}</span>{/if}
		<span class="text-muted-foreground">{m.inv_col_reorder()} {r.reorderPoint == null ? m.inv_reorder_default({ count: n(data.lowStockThreshold) }) : n(r.reorderPoint)}</span>
	</span>
	<span class="mt-2 flex flex-wrap items-center gap-2">
		{#if r.managed}
			<span class="type-caption text-[color:var(--admin-attention-text)]">{m.inv_managed_badge({ app: data.stockOwner ?? 'Tonbab' })}</span>
		{:else}
			<Button
				variant="outline"
				size="sm"
				onclick={(e: MouseEvent) => {
					e.preventDefault();
					e.stopPropagation();
					openAdjust(r);
				}}
			>
				<SlidersHorizontal aria-hidden="true" />
				{m.inv_adjust()}
			</Button>
		{/if}
		<Button
			variant="ghost"
			size="sm"
			onclick={(e: MouseEvent) => {
				e.preventDefault();
				e.stopPropagation();
				openHistory(r);
			}}
		>
			<History aria-hidden="true" />
			{m.inv_history()}
		</Button>
		{#if !r.managed}
			<Button
				variant="ghost"
				size="sm"
				onclick={(e: MouseEvent) => {
					e.preventDefault();
					e.stopPropagation();
					openReorder(r);
				}}
			>
				<BellRing aria-hidden="true" />
				{m.inv_reorder_edit()}
			</Button>
		{/if}
	</span>
{/snippet}

<svelte:head>
	<title>{m.inv_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.inv_title()}
	width="wide"
	backHref={resolve('/(admin)/admin/shop/products')}
	backLabel={m.shop_admin_products()}
	secondaryActions={[
		{ label: m.po_title(), icon: ClipboardList, href: resolve('/(admin)/admin/shop/purchase-orders') },
		{ label: m.tr_title(), icon: ArrowLeftRight, href: resolve('/(admin)/admin/shop/transfers') },
		{ label: m.sc_title(), icon: ClipboardCheck, href: resolve('/(admin)/admin/shop/stock-counts') },
		{ label: m.shop_prod_import_csv(), icon: FileUp, href: resolve('/(admin)/admin/shop/inventory/import') },
		{ label: m.shop_admin_export_csv(), icon: Download, href: exportHref }
	]}
>
	{#if data.stockOwner}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.inv_managed_banner({ app: data.stockOwner })}</Banner>
		</div>
	{/if}

	<section aria-labelledby="inventory-metrics-title" class="mb-[var(--admin-space-section)]">
		<h2 id="inventory-metrics-title" class="sr-only">{m.shop_metrics_title()}</h2>
		<div
			class="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:scroll-px-0 sm:px-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:pb-0"
		>
			<StatCard class="min-w-[9.5rem] flex-1 snap-start lg:min-w-0" label={m.inv_metric_tracked()} value={n(data.counts.all)} />
			<StatCard
				class="min-w-[9.5rem] flex-1 snap-start lg:min-w-0"
				label={m.shop_prod_stock_out()}
				value={n(data.counts.out)}
				tone={data.counts.out > 0 ? 'bad' : 'neutral'}
				href={data.counts.out > 0 ? '?stock=out' : undefined}
			/>
			<StatCard
				class="min-w-[9.5rem] flex-1 snap-start lg:min-w-0"
				label={m.shop_metrics_low_stock()}
				hint={m.inv_low_hint()}
				value={n(data.counts.low)}
				tone={data.counts.low > 0 ? 'warn' : 'neutral'}
				href={data.counts.low > 0 ? '?stock=low' : undefined}
			/>
			<StatCard class="min-w-[9.5rem] flex-1 snap-start lg:min-w-0" label={m.inv_metric_units()} value={n(data.counts.units)} />
		</div>
	</section>

	{#if data.reorder.length && !data.stockOwner}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="attention">
				{m.inv_reorder_hint({ count: n(data.reorder.length) })}
				{#snippet action()}
					<Button variant="outline" size="sm" href={`${resolve('/(admin)/admin/shop/purchase-orders/new')}?${poQuery(data.reorder)}`}>
						<ClipboardList aria-hidden="true" />
						{m.inv_reorder_create()}
					</Button>
				{/snippet}
			</Banner>
		</div>
	{/if}

	<IndexTable
		caption={m.inv_title()}
		{columns}
		rows={data.rows}
		getKey={(r) => r.key}
		rowLabel={rowName}
		thumbnail={thumb}
		mobileRow={mobileCard}
		savedViews={data.savedViews}
		savedViewResource="inventory"
		searchPlaceholder={m.inv_search()}
		{filters}
		sortKey={data.sort ?? undefined}
		sortDir={data.dir}
		selectable={data.rows.some((r) => !r.managed)}
		{selected}
		onSelectionChange={(keys) => (selected = keys.filter((k) => data.rows.some((r) => r.key === k && !r.managed)))}
		page={data.page}
		pageSize={data.pageSize}
		total={data.total}
	>
		{#snippet bulkActions()}
			<Button variant="outline" size="sm" onclick={() => openAdjust(null)}>
				<SlidersHorizontal aria-hidden="true" />
				{m.inv_adjust_many({ count: n(selected.length) })}
			</Button>
			<Button variant="outline" size="sm" onclick={() => openReorder(null)}>
				<BellRing aria-hidden="true" />
				{m.inv_reorder_many({ count: n(selected.length) })}
			</Button>
			<Button variant="outline" size="sm" onclick={createPoForSelection}>
				<ClipboardList aria-hidden="true" />
				{m.inv_create_po()}
			</Button>
		{/snippet}
		{#snippet empty()}
			<EmptyState icon={Boxes} title={m.inv_empty()} description={m.inv_empty_help()} />
		{/snippet}
	</IndexTable>
</Page>

<Modal
	bind:open={adjustOpen}
	title={target ? m.inv_adjust_row({ name: rowName(target) }) : m.inv_adjust_many({ count: n(bulkKeys.length) })}
>
	<form id="inventory-adjust" class="space-y-4" onsubmit={submitAdjust} novalidate>
		{#if adjustError}
			<Banner tone="critical">{adjustError}</Banner>
		{/if}
		<fieldset class="space-y-2">
			<legend class="type-label">{m.inv_mode()}</legend>
			<div class="inline-flex rounded-md border border-border p-0.5" role="radiogroup" aria-label={m.inv_mode()}>
				{#each [['delta', m.inv_mode_delta()], ['set', m.inv_mode_set()]] as [value, label] (value)}
					<label
						class="inline-flex min-h-11 cursor-pointer items-center rounded px-3 type-control md:min-h-8 {mode === value
							? 'bg-primary text-primary-foreground'
							: 'text-foreground'} has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
					>
						<input class="sr-only" type="radio" name="mode" {value} bind:group={mode} />
						{label}
					</label>
				{/each}
			</div>
		</fieldset>
		<FormField label={m.inv_qty()} help={mode === 'set' ? m.inv_qty_help_set() : m.inv_qty_help_delta()} required>
			{#snippet control(a)}
				<TextInput
					id={a.id}
					aria-describedby={a.describedBy}
					name="qty"
					width="short"
					inputmode="numeric"
					autocomplete="off"
					bind:value={qty}
					required
				/>
			{/snippet}
		</FormField>
		{#if preview}
			<p class="type-body text-muted-foreground" aria-live="polite">{preview}</p>
		{/if}
		{#if target && data.locations.length > 1}
			<FormField label={m.inv_location()} help={m.inv_location_help()}>
				{#snippet control(a)}
					<Select id={a.id} aria-describedby={a.describedBy} name="locationId" bind:value={adjustLocation}>
						{#each data.locations as l (l.id)}
							<option value={l.id}>{locationLabel(l)}</option>
						{/each}
					</Select>
				{/snippet}
			</FormField>
		{/if}
		<FormField label={m.inv_reason()} required>
			{#snippet control(a)}
				<Select id={a.id} aria-describedby={a.describedBy} name="reason" bind:value={reason}>
					{#each data.reasons as r (r)}
						<option value={r}>{reasonLabel(r)}</option>
					{/each}
				</Select>
			{/snippet}
		</FormField>
		<FormField label={m.inv_note()} optional>
			{#snippet control(a)}
				<Textarea id={a.id} aria-describedby={a.describedBy} name="note" rows={2} maxlength={500} bind:value={note} />
			{/snippet}
		</FormField>
	</form>
	{#snippet footer()}
		<Button variant="outline" onclick={() => (adjustOpen = false)}>{m.admin_cancel()}</Button>
		<Button type="submit" form="inventory-adjust" disabled={saving}>{m.inv_save()}</Button>
	{/snippet}
</Modal>

<Modal
	bind:open={reorderOpen}
	title={reorderTarget ? m.inv_reorder_for({ name: rowName(reorderTarget) }) : m.inv_reorder_many({ count: n(reorderKeys.length) })}
>
	<form id="inventory-reorder" class="space-y-4" onsubmit={submitReorder} novalidate>
		{#if reorderError}
			<Banner tone="critical">{reorderError}</Banner>
		{/if}
		<p class="type-body text-muted-foreground">{m.inv_reorder_intro()}</p>
		{#if !reorderTarget}
			<label class="flex items-start gap-2 type-body">
				<input type="checkbox" bind:checked={reorderClear} class="mt-0.5 h-5 w-5 shrink-0 rounded border-input accent-primary sm:h-4 sm:w-4" />
				<span>{m.inv_reorder_clear({ count: n(data.lowStockThreshold) })}</span>
			</label>
		{/if}
		{#if reorderTarget || !reorderClear}
			<FormField
				label={m.inv_reorder_point()}
				help={reorderTarget
					? m.inv_reorder_point_help({ count: n(data.lowStockThreshold) })
					: m.inv_reorder_bulk_help()}
			>
				{#snippet control(a)}
					<TextInput
						id={a.id}
						aria-describedby={a.describedBy}
						name="reorderPoint"
						width="short"
						inputmode="numeric"
						autocomplete="off"
						placeholder={reorderTarget ? String(data.lowStockThreshold) : ''}
						bind:value={reorderPoint}
					/>
				{/snippet}
			</FormField>
			<FormField label={m.inv_reorder_qty()} help={reorderTarget ? m.inv_reorder_qty_help() : m.inv_reorder_bulk_help()} optional>
				{#snippet control(a)}
					<TextInput
						id={a.id}
						aria-describedby={a.describedBy}
						name="reorderQty"
						width="short"
						inputmode="numeric"
						autocomplete="off"
						bind:value={reorderQty}
					/>
				{/snippet}
			</FormField>
		{/if}
		{#if reorderTarget}
			<p class="type-caption text-muted-foreground">
				{m.inv_reorder_now({ available: n(reorderTarget.variantAvailable), incoming: n(reorderTarget.variantIncoming) })}
			</p>
		{/if}
	</form>
	{#snippet footer()}
		<Button variant="outline" onclick={() => (reorderOpen = false)}>{m.admin_cancel()}</Button>
		<Button type="submit" form="inventory-reorder" disabled={reorderSaving}>{m.inv_save()}</Button>
	{/snippet}
</Modal>

<Sheet.Root bind:open={historyOpen}>
	<Sheet.Content>
		<Sheet.Header>
			<Sheet.Title>{m.inv_history_title()}</Sheet.Title>
			{#if historyFor}
				<Sheet.Description>
					{rowName(historyFor)}{#if historyFor.sku} · {historyFor.sku}{/if}
				</Sheet.Description>
			{/if}
		</Sheet.Header>
		<Sheet.Body>
			{#if historyFailed}
				<Banner tone="critical">{m.inv_history_error()}</Banner>
			{:else if history === null}
				<p class="type-body text-muted-foreground" aria-live="polite">{m.inv_history_loading()}</p>
			{:else if history.length === 0}
				<p class="type-body text-muted-foreground">{m.inv_history_empty()}</p>
			{:else}
				<ol class="divide-y divide-border">
					{#each history as h (h.id)}
						{@const link = historyRefLink(h)}
						<li class="flex items-start justify-between gap-3 py-3">
							<div class="min-w-0">
								<p class="type-body font-medium">{reasonLabel(h.reason)}</p>
								<p class="type-caption text-muted-foreground">
									{when(h.createdAt)}{#if h.actorName} · {m.inv_history_by({ name: h.actorName })}{/if}
								</p>
								{#if link}
									<p class="type-caption">
										{#if link.orderId}
											<a class="underline underline-offset-2" href={resolve('/(admin)/admin/shop/orders/[id]', { id: link.orderId })}>{link.label}</a>
										{:else if link.productId}
											<a class="underline underline-offset-2" href={resolve('/(admin)/admin/shop/products/[id]', { id: link.productId })}>{link.label}</a>
										{:else if link.purchaseOrderId}
											<a class="underline underline-offset-2" href={resolve('/(admin)/admin/shop/purchase-orders/[id]', { id: link.purchaseOrderId })}>{link.label}</a>
										{:else if link.transferId}
											<a class="underline underline-offset-2" href={resolve('/(admin)/admin/shop/transfers/[id]', { id: link.transferId })}>{link.label}</a>
										{:else if link.countId}
											<a class="underline underline-offset-2" href={resolve('/(admin)/admin/shop/stock-counts/[id]', { id: link.countId })}>{link.label}</a>
										{:else}
											<span class="text-muted-foreground">{link.label}</span>
										{/if}
									</p>
								{/if}
								{#if h.note}
									<p class="type-caption mt-0.5 break-words text-muted-foreground">{h.note}</p>
								{/if}
							</div>
							<div class="shrink-0 text-right tabular-nums">
								<p
									class="type-body font-semibold {h.delta < 0
										? 'text-[color:var(--admin-critical-text)]'
										: 'text-[color:var(--admin-success-text)]'}"
								>
									{signed(h.delta)}
								</p>
								<p class="type-caption text-muted-foreground">{m.inv_history_balance({ count: n(h.balance) })}</p>
							</div>
						</li>
					{/each}
				</ol>
				{#if history.length >= HISTORY_LIMIT}
					<p class="type-caption mt-3 text-muted-foreground">{m.inv_history_limit({ count: n(HISTORY_LIMIT) })}</p>
				{/if}
			{/if}
		</Sheet.Body>
	</Sheet.Content>
</Sheet.Root>
