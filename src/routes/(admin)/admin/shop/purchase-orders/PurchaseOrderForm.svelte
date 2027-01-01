<script lang="ts">
	/**
	 * The purchase-order form (#368, part 4), used by /new and by a draft's
	 * page. `mode="details"` is for an order already sent: its lines are
	 * what was ordered, so only the expected date, reference and notes
	 * change. Lines post as JSON in one hidden field.
	 */
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { PackagePlus, Trash2 } from '@lucide/svelte';
	import { Banner, Button, Card, FormField, ResourceLayout, Select, TextInput, Textarea } from '$lib/components/admin/kit';
	import { ResourcePicker, toast, type PickerItem } from '$lib/components/admin';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatMoney, formatNumber } from '$lib/i18n/format';
	import { locationLabel } from '../inventory/labels';
	import { purchasingError } from './labels';

	type Variant = {
		id: string;
		title: string;
		sku: string | null;
		vendor: string | null;
		costSatang: number | null;
		imageMediaId: string | null;
	};
	type Initial = {
		supplierId: string;
		locationId: string;
		expectedAt: string;
		reference: string;
		notes: string;
		lines: Array<{ variantId: string; qty: number; unitCostSatang: number | null; title?: string; sku?: string | null }>;
	};

	let {
		suppliers,
		locations,
		variants,
		initial,
		mode = 'full',
		stockOwner = null,
		formId = 'po-form',
		onSaving
	}: {
		suppliers: Array<{ id: string; name: string; paymentTerms: string | null }>;
		locations: Array<{ id: string; name: string; isDefault: boolean }>;
		variants: Variant[];
		initial: Initial;
		mode?: 'full' | 'details';
		stockOwner?: string | null;
		formId?: string;
		onSaving?: (saving: boolean) => void;
	} = $props();

	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const toBaht = (s: number | null) => (s === null ? '' : (s / 100).toFixed(2));
	const byId = $derived(new Map(variants.map((v) => [v.id, v])));

	type Line = { variantId: string; title: string; sku: string | null; qty: string; cost: string };
	function lineFrom(l: Initial['lines'][number]): Line {
		const v = byId.get(l.variantId);
		return {
			variantId: l.variantId,
			title: v?.title ?? l.title ?? l.variantId,
			sku: v?.sku ?? l.sku ?? null,
			qty: String(l.qty),
			cost: toBaht(l.unitCostSatang)
		};
	}

	// The form owns its copy; the page passes `initial` once.
	// svelte-ignore state_referenced_locally
	let supplierId = $state(initial.supplierId);
	// svelte-ignore state_referenced_locally
	let locationId = $state(initial.locationId);
	// svelte-ignore state_referenced_locally
	let expectedAt = $state(initial.expectedAt);
	// svelte-ignore state_referenced_locally
	let reference = $state(initial.reference);
	// svelte-ignore state_referenced_locally
	let notes = $state(initial.notes);
	// svelte-ignore state_referenced_locally
	let lines = $state<Line[]>(initial.lines.map(lineFrom));
	let formError = $state<string | null>(null);
	let pickerOpen = $state(false);

	const supplier = $derived(suppliers.find((s) => s.id === supplierId) ?? null);
	const costOf = (l: Line) => {
		const c = Number(l.cost.replace(/,/g, ''));
		const q = Number(l.qty);
		return l.cost.trim() === '' || !Number.isFinite(c) || !Number.isInteger(q) ? null : Math.round(c * 100) * q;
	};
	const totals = $derived({
		units: lines.reduce((a, l) => a + (Number.isInteger(Number(l.qty)) ? Number(l.qty) : 0), 0),
		cost: lines.reduce((a, l) => a + (costOf(l) ?? 0), 0)
	});
	const linesJson = $derived(
		JSON.stringify(lines.map((l) => ({ variantId: l.variantId, qty: l.qty.trim(), unitCost: l.cost.trim() })))
	);

	const pickerItems = $derived<PickerItem[]>(
		variants.map((v) => ({
			id: v.id,
			title: v.title,
			subtitle: v.sku ?? undefined,
			thumbnailUrl: v.imageMediaId ? `/api/media/${v.imageMediaId}` : undefined,
			keywords: [v.vendor ?? '', v.sku ?? ''].filter(Boolean)
		}))
	);

	function pick(ids: string[]) {
		const keep = lines.filter((l) => ids.includes(l.variantId));
		for (const id of ids) {
			if (keep.some((l) => l.variantId === id)) continue;
			const v = byId.get(id);
			if (v) keep.push(lineFrom({ variantId: id, qty: 1, unitCostSatang: v.costSatang }));
		}
		lines = keep;
	}

	function removeLine(i: number) {
		lines = lines.filter((_, j) => j !== i);
	}
</script>

<form
	id={formId}
	method="POST"
	action="?/save"
	novalidate
	use:enhance={() => {
		formError = null;
		onSaving?.(true);
		return async ({ result, update }) => {
			onSaving?.(false);
			if (result.type === 'failure') {
				formError = purchasingError(result.data?.error, stockOwner);
				window.scrollTo({ top: 0, behavior: 'smooth' });
				return;
			}
			if (result.type === 'success') toast.success(m.po_saved());
			await update({ reset: false });
		};
	}}
>
	<input type="hidden" name="lines" value={linesJson} />
	{#if formError}
		<div class="mb-4"><Banner tone="critical">{formError}</Banner></div>
	{/if}
	<ResourceLayout>
		{#snippet main()}
			{#if mode === 'full'}
				<Card title={m.po_lines_title()} description={m.po_lines_help()}>
					{#snippet action()}
						<Button type="button" variant="outline" size="sm" onclick={() => (pickerOpen = true)}>
							<PackagePlus aria-hidden="true" />
							{m.po_add_products()}
						</Button>
					{/snippet}
					{#if lines.length === 0}
						<p class="type-body text-muted-foreground">{m.po_lines_empty()}</p>
					{:else}
						<div
							class="hidden gap-3 border-b border-border pb-2 type-caption text-muted-foreground md:grid md:grid-cols-[minmax(0,1fr)_6rem_8rem_7rem_2.75rem]"
							aria-hidden="true"
						>
							<span>{m.po_col_product()}</span>
							<span>{m.po_col_qty()}</span>
							<span>{m.po_col_unit_cost()}</span>
							<span class="text-right">{m.po_col_line_total()}</span>
							<span></span>
						</div>
						<ul class="divide-y divide-border">
							{#each lines as line, i (line.variantId)}
								<li class="grid grid-cols-[1fr_1fr_auto] items-end gap-x-3 gap-y-2 py-3 md:grid-cols-[minmax(0,1fr)_6rem_8rem_7rem_2.75rem] md:items-center">
									<span class="col-span-3 min-w-0 md:col-span-1">
										<span class="type-body block truncate font-medium">{line.title}</span>
										{#if line.sku}<span class="type-caption block truncate text-muted-foreground">{line.sku}</span>{/if}
									</span>
									<label class="block">
										<span class="type-caption mb-1 block text-muted-foreground md:sr-only">{m.po_col_qty()}</span>
										<TextInput
											inputmode="numeric"
											autocomplete="off"
											aria-label={m.po_qty_for({ name: line.title })}
											bind:value={line.qty}
										/>
									</label>
									<label class="block">
										<span class="type-caption mb-1 block text-muted-foreground md:sr-only">{m.po_col_unit_cost()}</span>
										<TextInput
											inputmode="decimal"
											autocomplete="off"
											placeholder="0.00"
											aria-label={m.po_cost_for({ name: line.title })}
											bind:value={line.cost}
										/>
									</label>
									<span class="type-body hidden text-right tabular-nums md:block">
										{costOf(line) === null ? '—' : formatMoney(costOf(line), locale)}
									</span>
									<Button
										type="button"
										variant="ghost"
										size="icon"
										aria-label={m.po_remove_line({ name: line.title })}
										onclick={() => removeLine(i)}
									>
										<Trash2 aria-hidden="true" />
									</Button>
								</li>
							{/each}
						</ul>
						<div class="flex flex-wrap justify-end gap-x-6 gap-y-1 border-t border-border pt-3 type-body">
							<span class="text-muted-foreground">{m.po_total_units({ count: n(totals.units) })}</span>
							<span class="font-semibold tabular-nums">{m.po_total_cost({ amount: formatMoney(totals.cost, locale) })}</span>
						</div>
					{/if}
				</Card>
			{/if}
			<Card title={m.po_details_title()}>
				<div class="grid gap-4 sm:grid-cols-2">
					<FormField label={m.po_expected()} optional>
						{#snippet control(a)}
							<TextInput id={a.id} aria-describedby={a.describedBy} type="date" name="expectedAt" bind:value={expectedAt} />
						{/snippet}
					</FormField>
					<FormField label={m.po_reference()} help={m.po_reference_help()} optional>
						{#snippet control(a)}
							<TextInput id={a.id} aria-describedby={a.describedBy} name="reference" maxlength={120} bind:value={reference} />
						{/snippet}
					</FormField>
				</div>
				<div class="mt-4">
					<FormField label={m.po_notes()} help={m.po_notes_help()} optional>
						{#snippet control(a)}
							<Textarea id={a.id} aria-describedby={a.describedBy} name="notes" rows={3} maxlength={2000} bind:value={notes} />
						{/snippet}
					</FormField>
				</div>
			</Card>
		{/snippet}
		{#snippet priority()}
			{#if mode === 'full'}
				<Card title={m.po_supplier_title()}>
					<FormField label={m.po_col_supplier()} help={m.po_supplier_help()}>
						{#snippet control(a)}
							<Select id={a.id} aria-describedby={a.describedBy} name="supplierId" bind:value={supplierId}>
								<option value="">{m.po_no_supplier()}</option>
								{#each suppliers as s (s.id)}
									<option value={s.id}>{s.name}</option>
								{/each}
							</Select>
						{/snippet}
					</FormField>
					{#if supplier?.paymentTerms}
						<p class="type-help mt-2 text-muted-foreground">{m.po_payment_terms_note({ terms: supplier.paymentTerms })}</p>
					{/if}
					<p class="type-help mt-2">
						<a class="inline-flex min-h-11 items-center underline underline-offset-2 md:min-h-0" href={resolve('/(admin)/admin/shop/suppliers')}>{m.po_manage_suppliers()}</a>
					</p>
				</Card>
			{/if}
		{/snippet}
		{#snippet aside()}
			{#if mode === 'full'}
				<Card title={m.po_destination_title()}>
					{#if locations.length > 1}
						<FormField label={m.inv_location()} help={m.po_destination_help()}>
							{#snippet control(a)}
								<Select id={a.id} aria-describedby={a.describedBy} name="locationId" bind:value={locationId}>
									{#each locations as l (l.id)}
										<option value={l.id}>{locationLabel(l)}</option>
									{/each}
								</Select>
							{/snippet}
						</FormField>
					{:else}
						<input type="hidden" name="locationId" value={locationId} />
						<p class="type-body">{locations[0] ? locationLabel(locations[0]) : '—'}</p>
						<p class="type-help text-muted-foreground">{m.po_destination_help()}</p>
					{/if}
				</Card>
			{/if}
		{/snippet}
	</ResourceLayout>
</form>

<ResourcePicker
	bind:open={pickerOpen}
	title={m.po_add_products()}
	items={pickerItems}
	selected={lines.map((l) => l.variantId)}
	confirmLabel={m.shop_prod_done()}
	onConfirm={pick}
/>
