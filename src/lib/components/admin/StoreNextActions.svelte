<script lang="ts">
	/**
	 * Store Home next actions (#363). One row per thing to do, each a link
	 * to the filtered screen where it gets done. The loader decides which
	 * rows exist (`$lib/shop/next-actions`); this only words them.
	 *
	 * The count sits at the end of the row as a number instead of inside
	 * the sentence, so Thai and English read the same with no plurals.
	 */
	import * as m from '$lib/paraglide/messages';
	import { formatNumber } from '$lib/i18n/format';
	import { getLocale } from '$lib/paraglide/runtime';
	import { ChevronRight, CircleAlert, Info, TriangleAlert } from '@lucide/svelte';
	import Card from './Card.svelte';
	import List from './kit/List.svelte';
	import ListRow from './kit/ListRow.svelte';
	import type { NextAction } from '$lib/shop/next-actions';

	let {
		actions,
		lowStockThreshold,
		class: className = ''
	}: {
		actions: NextAction[];
		lowStockThreshold: number;
		class?: string;
	} = $props();

	const providerName = (p: string | undefined) =>
		p === 'stripe' ? 'Stripe' : p === 'beam' ? 'Beam' : (p ?? '');

	function words(a: NextAction): { title: string; meta: string } {
		switch (a.kind) {
			case 'no_payment_method':
				return { title: m.shop_home_act_no_payment(), meta: m.shop_home_act_no_payment_body() };
			case 'webhook_missing': {
				const provider = providerName(a.provider);
				return {
					title: m.shop_home_act_webhook({ provider }),
					meta: m.shop_home_act_webhook_body({ provider })
				};
			}
			case 'slips_to_review':
				return { title: m.shop_home_act_slips(), meta: m.shop_home_act_slips_body() };
			case 'unpaid_promptpay':
				return { title: m.shop_home_act_unpaid_pp(), meta: m.shop_home_act_unpaid_pp_body() };
			case 'to_fulfil':
				return { title: m.shop_home_act_fulfil(), meta: m.shop_home_act_fulfil_body() };
			case 'refund_due':
				return { title: m.shop_home_act_refund(), meta: m.shop_home_act_refund_body() };
			case 'out_of_stock':
				return { title: m.shop_home_act_out(), meta: m.shop_home_act_out_body() };
			case 'low_stock':
				return {
					title: m.shop_home_act_low(),
					meta: m.shop_home_act_low_body({ threshold: String(lowStockThreshold) })
				};
			case 'checkout_dropoff':
				return {
					title: m.shop_home_act_dropoff(),
					meta: m.shop_home_act_dropoff_body({
						started: formatNumber(a.started ?? 0, getLocale()),
						paid: formatNumber(a.paid ?? 0, getLocale())
					})
				};
		}
	}

	/** Count-less rows (a setting to fix) end with a word instead of a number. */
	const hasCount = (a: NextAction) => a.kind !== 'no_payment_method' && a.kind !== 'webhook_missing';
</script>

<Card title={m.shop_home_actions_title()} flush class={className}>
	<List>
		{#each actions as a (a.kind + (a.provider ?? ''))}
			{@const w = words(a)}
			<ListRow href={a.href} title={w.title} meta={w.meta} wrapMeta>
				{#snippet leading()}
					{#if a.tone === 'critical'}
						<CircleAlert class="h-5 w-5 text-destructive" aria-hidden="true" />
					{:else if a.tone === 'attention'}
						<TriangleAlert class="h-5 w-5 text-[color:var(--admin-attention-text)]" aria-hidden="true" />
					{:else}
						<Info class="h-5 w-5 ink-subdued" aria-hidden="true" />
					{/if}
				{/snippet}
				{#snippet trailing()}
					{#if hasCount(a)}
						<span class="type-label type-medium" data-count>{formatNumber(a.count, getLocale())}</span>
					{:else}
						<span class={a.tone === 'critical' ? 'ink-critical type-medium' : 'ink-subdued'}>
							{m.shop_home_act_fix()}
						</span>
					{/if}
					<ChevronRight class="h-4 w-4 ink-subdued" aria-hidden="true" />
				{/snippet}
			</ListRow>
		{/each}
	</List>
</Card>
