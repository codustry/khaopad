<script lang="ts">
	/**
	 * Related products on an article (v3.4 federation): the products the
	 * article links to, each with how it is linked, plus an "Add product"
	 * search picker.
	 *
	 * Renders INSIDE the article editor's form and posts with it: one
	 * `refs` value per link (`productId:refKind`) plus a `refs_present`
	 * marker, so the page's one SaveBar saves the links with the rest of
	 * the article. `snapshot` is bound by the form for dirty tracking.
	 *
	 * Only linked products are listed. The catalogue (up to 100 active
	 * products) is only shown in the picker, so a shop with many products
	 * does not turn the editor into a long list of selects.
	 */
	import { Plus, X } from '@lucide/svelte';
	import Button from './kit/Button.svelte';
	import Card from './Card.svelte';
	import Section from './CardSection.svelte';
	import Select from './Select.svelte';
	import ResourcePicker from './ResourcePicker.svelte';
	import * as m from '$lib/paraglide/messages';
	import {
		applyPickedProducts,
		refsFormValues,
		refsSnapshot,
		setRefKind,
		type ProductRef,
		type RefKind
	} from './related-products';

	type ProductChoice = { id: string; title: string; slug: string };

	let {
		currentRefs,
		productChoices,
		/** Labels for linked products missing from `productChoices` (inactive). */
		knownProducts = [],
		snapshot = $bindable('')
	}: {
		currentRefs: ProductRef[];
		productChoices: ProductChoice[];
		knownProducts?: ProductChoice[];
		snapshot?: string;
	} = $props();

	// Writable $derived: follows the article's saved refs (a save or a
	// navigation resets it) and stays locally assignable while editing.
	let linked = $derived<ProductRef[]>(currentRefs.map((r) => ({ ...r })));
	let pickerOpen = $state(false);

	$effect(() => {
		snapshot = refsSnapshot(linked);
	});

	const byId = $derived(
		new Map([...knownProducts, ...productChoices].map((p) => [p.id, p] as const))
	);
	const pickerItems = $derived(
		productChoices.map((p) => ({ id: p.id, title: p.title, subtitle: p.slug, keywords: [p.slug] }))
	);

	function remove(productId: string) {
		linked = linked.filter((r) => r.productId !== productId);
	}
</script>

<Card title={m.admin_related_products()} flush>
	{#snippet action()}
		{#if productChoices.length > 0}
			<Button type="button" variant="outline" size="sm" onclick={() => (pickerOpen = true)}>
				<Plus aria-hidden="true" />
				{m.admin_related_add()}
			</Button>
		{/if}
	{/snippet}

	<input type="hidden" name="refs_present" value="1" />
	{#each refsFormValues(linked) as value (value)}
		<input type="hidden" name="refs" {value} />
	{/each}

	{#if productChoices.length === 0 && linked.length === 0}
		<Section>
			<p class="type-body ink-subdued">{m.admin_related_products_empty()}</p>
		</Section>
	{:else if linked.length === 0}
		<Section>
			<p class="type-body ink-subdued">{m.admin_related_none_linked()}</p>
		</Section>
	{:else}
		<ul class="divide-y divide-border border-b border-border">
			{#each linked as ref (ref.productId)}
				{@const product = byId.get(ref.productId)}
				{@const selectId = `related-${ref.productId}`}
				<li
					class="flex min-h-[var(--admin-row-h)] flex-wrap items-center gap-x-3 gap-y-1 px-[var(--admin-space-card)] py-2"
				>
					<label for={selectId} class="min-w-0 flex-1">
						<span class="type-label block truncate">{product?.title ?? ref.productId}</span>
						{#if product}
							<span class="type-help ink-subdued block truncate font-mono">{product.slug}</span>
						{/if}
					</label>
					<Select
						id={selectId}
						value={ref.refKind}
						onchange={(e: Event) =>
							(linked = setRefKind(
								linked,
								ref.productId,
								(e.currentTarget as HTMLSelectElement).value as RefKind
							))}
						class="w-40 shrink-0"
					>
						<option value="featured">{m.admin_related_kind_featured()}</option>
						<option value="mentioned">{m.admin_related_kind_mentioned()}</option>
						<option value="promoted">{m.admin_related_kind_promoted()}</option>
					</Select>
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						onclick={() => remove(ref.productId)}
						aria-label={m.admin_related_remove({ name: product?.title ?? ref.productId })}
					>
						<X aria-hidden="true" />
					</Button>
				</li>
			{/each}
		</ul>
	{/if}

	{#if productChoices.length > 0 || linked.length > 0}
		<Section>
			<p class="type-help ink-subdued">
				<strong>{m.admin_related_kind_featured()}</strong> = {m.admin_related_featured_help()} ·
				<strong>{m.admin_related_kind_mentioned()}</strong> = {m.admin_related_mentioned_help()} ·
				<strong>{m.admin_related_kind_promoted()}</strong> = {m.admin_related_promoted_help()}
				{m.admin_related_cards_note()}
			</p>
			<p class="type-help ink-subdued">
				<!-- &lbrace;/&rbrace; entities rather than {'{'} mustaches: Svelte
				     treats a bare { as an expression delimiter, and the entity
				     form renders identically without a useless interpolation. -->
				{m.admin_related_tip_before()}
				<code>:::product&lbrace;slug=your-product&rbrace;</code>
				{m.admin_related_tip_after()}
			</p>
		</Section>
	{/if}
</Card>

<ResourcePicker
	bind:open={pickerOpen}
	title={m.admin_related_add()}
	items={pickerItems}
	selected={linked.map((r) => r.productId)}
	searchLabel={m.admin_related_search()}
	confirmLabel={m.admin_related_add_confirm()}
	onConfirm={(ids) => (linked = applyPickedProducts(linked, ids))}
/>
