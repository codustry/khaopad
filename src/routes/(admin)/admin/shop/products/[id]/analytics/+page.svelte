<script lang="ts">
	import { resolve } from '$app/paths';
	import { Page, Banner, StatCard } from '$lib/components/admin/kit';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { localizedTitle } from '$lib/i18n/localized-title';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const a = $derived(data.analytics);
	// Same fallback as the product editor: admin locale → en → th → slug.
	const productTitle = $derived(
		localizedTitle(data.productLocalizations, getLocale(), data.productSlug ?? data.productId)
	);
	function pct(x: number): string {
		return `${Math.round(x * 1000) / 10}%`;
	}
</script>

<svelte:head>
	<title>{m.shop_admin_analytics()} — {productTitle} — {adminBrand()}</title>
</svelte:head>

<Page
	width="default"
	title={m.shop_admin_analytics()}
	description={m.shop_admin_analytics_desc({ title: productTitle, days: String(a.windowDays) })}
	breadcrumbs={[
		{ label: m.shop_admin_products(), href: resolve('/(admin)/admin/shop/products') },
		{
			label: productTitle,
			href: resolve('/(admin)/admin/shop/products/[id]', { id: data.productId })
		},
		{ label: m.shop_admin_analytics() }
	]}
>
	<!-- Three compact tiles; stays three across on a phone. -->
	<div class="grid grid-cols-3 gap-2 sm:gap-[var(--admin-space-section)]">
		<StatCard label={m.shop_admin_views()} value={a.productViews.toLocaleString()} />
		<StatCard
			label={m.shop_admin_adds_to_cart()}
			value={a.addsToCart.toLocaleString()}
			hint={m.shop_admin_pct_of_views({ pct: pct(a.addToCartRate) })}
		/>
		<StatCard
			label={m.shop_admin_purchases()}
			value={a.purchases.toLocaleString()}
			hint={m.shop_admin_pct_of_adds({ pct: pct(a.purchaseRate) })}
		/>
	</div>

	<Banner class="mt-[var(--admin-space-section)]">
		{m.shop_admin_analytics_note()}
	</Banner>
</Page>
