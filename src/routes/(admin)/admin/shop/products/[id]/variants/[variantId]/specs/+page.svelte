<script lang="ts">
	/**
	 * One variant's own spec values (#386). The panel shows the product's
	 * value, marked, wherever the variant has none of its own.
	 */
	import * as m from '$lib/paraglide/messages';
	import { resolve } from '$app/paths';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { Page } from '$lib/components/admin/kit';
	import SpecPanel from '$lib/components/admin/specs/SpecPanel.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const variantName = $derived(data.variant.title || data.variant.sku || m.shop_variant_specs_default());
	const productHref = $derived(resolve('/(admin)/admin/shop/products/[id]', { id: data.productId }));
	const specForm = $derived(form as { specError?: string; specSuccess?: string } | null);
</script>

<svelte:head>
	<title>{m.shop_variant_specs_page_title({ variant: variantName })} — {data.productTitle} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.shop_variant_specs_page_title({ variant: variantName })}
	width="default"
	description={data.variant.sku ? `${data.productTitle} · ${data.variant.sku}` : data.productTitle}
	backHref={productHref}
	backLabel={m.shop_variant_specs_back()}
>
	<SpecPanel
		spec={data.spec}
		owner="shop_variant"
		supportedLocales={data.supportedLocales}
		specError={specForm?.specError ?? null}
		specSuccess={specForm?.specSuccess ?? null}
	/>
</Page>
