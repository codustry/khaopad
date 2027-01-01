<script lang="ts">
	/**
	 * The transfer form (#368, part 5), used by /new and by a draft's page.
	 * Pick where stock comes from and where it goes, then the items and
	 * how many. Each line shows what is available at the source. Lines
	 * post as JSON in one hidden field.
	 */
	import { enhance } from '$app/forms';
	import { PackagePlus, Trash2 } from '@lucide/svelte';
	import { Banner, Button, Card, FormField, ResourceLayout, Select, TextInput, Textarea } from '$lib/components/admin/kit';
	import { ResourcePicker, toast, type PickerItem } from '$lib/components/admin';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatNumber } from '$lib/i18n/format';
	import { locationLabel } from '../inventory/labels';
	import { stockOpsError } from './labels';

	type Variant = { id: string; title: string; sku: string | null; vendor: string | null; imageMediaId: string | null };
	type Initial = {
		fromLocationId: string;
		toLocationId: string;
		reference: string;
		notes: string;
		lines: Array<{ variantId: string; qty: number; title?: string; sku?: string | null }>;
	};

	let {
		locations,
		variants,
		available,
		initial,
		stockOwner = null,
		formId = 'transfer-form',
		onSaving
	}: {
		locations: Array<{ id: string; name: string; isDefault: boolean }>;
		variants: Variant[];
		available: Record<string, number>;
		initial: Initial;
		stockOwner?: string | null;
		formId?: string;
		onSaving?: (saving: boolean) => void;
	} = $props();

	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const byId = $derived(new Map(variants.map((v) => [v.id, v])));

	type Line = { variantId: string; title: string; sku: string | null; qty: string };
	function lineFrom(l: Initial['lines'][number]): Line {
		const v = byId.get(l.variantId);
		return { variantId: l.variantId, title: v?.title ?? l.title ?? l.variantId, sku: v?.sku ?? l.sku ?? null, qty: String(l.qty) };
	}

	// The form owns its copy; the page passes `initial` once.
	// svelte-ignore state_referenced_locally
	let fromLocationId = $state(initial.fromLocationId);
	// svelte-ignore state_referenced_locally
	let toLocationId = $state(initial.toLocationId);
	// svelte-ignore state_referenced_locally
	let reference = $state(initial.reference);
	// svelte-ignore state_referenced_locally
	let notes = $state(initial.notes);
	// svelte-ignore state_referenced_locally
	let lines = $state<Line[]>(initial.lines.map(lineFrom));
	let formError = $state<string | null>(null);
	let pickerOpen = $state(false);

	const availableAt = (variantId: string) => available[`${variantId}:${fromLocationId}`] ?? 0;
	const qtyOf = (l: Line) => (Number.isInteger(Number(l.qty)) ? Number(l.qty) : 0);
	const totalUnits = $derived(lines.reduce((a, l) => a + qtyOf(l), 0));
	const linesJson = $derived(JSON.stringify(lines.map((l) => ({ variantId: l.variantId, qty: l.qty.trim() }))));

	const pickerItems = $derived<PickerItem[]>(
		variants.map((v) => ({
			id: v.id,
			title: v.title,
			subtitle: [v.sku, m.tr_available_at({ count: n(availableAt(v.id)) })].filter(Boolean).join(' · '),
			thumbnailUrl: v.imageMediaId ? `/api/media/${v.imageMediaId}` : undefined,
			keywords: [v.vendor ?? '', v.sku ?? ''].filter(Boolean)
		}))
	);

	function pick(ids: string[]) {
		const keep = lines.filter((l) => ids.includes(l.variantId));
		for (const id of ids) {
			if (keep.some((l) => l.variantId === id)) continue;
			if (byId.get(id)) keep.push(lineFrom({ variantId: id, qty: 1 }));
		}
		lines = keep;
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
				formError = stockOpsError(result.data?.error, stockOwner);
				window.scrollTo({ top: 0, behavior: 'smooth' });
				return;
			}
			if (result.type === 'success') toast.success(m.tr_saved());
			await update({ reset: false });
		};
	}}
>
	<input type="hidden" name="lines" value={linesJson} />
	{#if formError}
		<div class="mb-4"><Banner tone="critical">{formError}</Banner></div>
	{/if}
	<ResourceLayout>
		{#snippet priority()}
			<Card title={m.tr_route_title()}>
				<div class="grid gap-4 sm:grid-cols-2">
					<FormField label={m.tr_from()} help={m.tr_from_help()}>
						{#snippet control(a)}
							<Select id={a.id} aria-describedby={a.describedBy} name="fromLocationId" bind:value={fromLocationId}>
								{#each locations as l (l.id)}
									<option value={l.id}>{locationLabel(l)}</option>
								{/each}
							</Select>
						{/snippet}
					</FormField>
					<FormField label={m.tr_to()} help={m.tr_to_help()}>
						{#snippet control(a)}
							<Select id={a.id} aria-describedby={a.describedBy} name="toLocationId" bind:value={toLocationId}>
								{#each locations as l (l.id)}
									<option value={l.id} disabled={l.id === fromLocationId}>{locationLabel(l)}</option>
								{/each}
							</Select>
						{/snippet}
					</FormField>
				</div>
				{#if fromLocationId === toLocationId}
					<p class="type-help mt-2 text-[color:var(--admin-critical-text)]">{m.tr_err_same_location()}</p>
				{/if}
			</Card>
		{/snippet}
		{#snippet main()}
			<Card title={m.tr_lines_title()} description={m.tr_lines_help()}>
				{#snippet action()}
					<Button type="button" variant="outline" size="sm" onclick={() => (pickerOpen = true)}>
						<PackagePlus aria-hidden="true" />
						{m.po_add_products()}
					</Button>
				{/snippet}
				{#if lines.length === 0}
					<p class="type-body text-muted-foreground">{m.tr_lines_empty()}</p>
				{:else}
					<ul class="divide-y divide-border">
						{#each lines as line, i (line.variantId)}
							{@const avail = availableAt(line.variantId)}
							<li class="flex items-center gap-3 py-3">
								<span class="min-w-0 flex-1">
									<span class="type-body block truncate font-medium">{line.title}</span>
									<span class="type-caption block truncate {qtyOf(line) > avail ? 'text-[color:var(--admin-critical-text)]' : 'text-muted-foreground'}">
										{[line.sku, m.tr_available_at({ count: n(avail) })].filter(Boolean).join(' · ')}
									</span>
								</span>
								<span class="w-20 shrink-0 sm:w-24">
									<TextInput inputmode="numeric" autocomplete="off" aria-label={m.po_qty_for({ name: line.title })} bind:value={line.qty} />
								</span>
								<Button type="button" variant="ghost" size="icon" aria-label={m.po_remove_line({ name: line.title })} onclick={() => (lines = lines.filter((_, j) => j !== i))}>
									<Trash2 aria-hidden="true" />
								</Button>
							</li>
						{/each}
					</ul>
					<div class="flex justify-end border-t border-border pt-3 type-body">
						<span class="font-semibold">{m.po_total_units({ count: n(totalUnits) })}</span>
					</div>
				{/if}
			</Card>
		{/snippet}
		{#snippet aside()}
			<Card title={m.po_details_title()}>
				<div class="space-y-4">
					<FormField label={m.tr_reference()} help={m.tr_reference_help()} optional>
						{#snippet control(a)}
							<TextInput id={a.id} aria-describedby={a.describedBy} name="reference" maxlength={120} bind:value={reference} />
						{/snippet}
					</FormField>
					<FormField label={m.po_notes()} optional>
						{#snippet control(a)}
							<Textarea id={a.id} aria-describedby={a.describedBy} name="notes" rows={3} maxlength={2000} bind:value={notes} />
						{/snippet}
					</FormField>
				</div>
			</Card>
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
