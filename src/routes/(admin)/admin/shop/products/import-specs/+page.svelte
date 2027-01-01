<script lang="ts">
	/**
	 * Spec values import for shop products (#194). The steps and preview
	 * are SpecCsvImport, shared with the registry entry import (#386).
	 */
	import { resolve } from '$app/paths';
	import { Download } from '@lucide/svelte';
	import { Page } from '$lib/components/admin/kit';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import SpecCsvImport from '$lib/components/admin/specs/SpecCsvImport.svelte';
	import * as m from '$lib/paraglide/messages';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const backHref = resolve('/(admin)/admin/shop/products');
</script>

<svelte:head>
	<title>{m.shop_spec_csv_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.shop_spec_csv_title()}
	width="default"
	description={m.shop_spec_csv_desc()}
	{backHref}
	backLabel={m.shop_admin_products()}
	secondaryActions={[{ label: m.shop_spec_csv_download(), icon: Download, href: resolve('/(admin)/admin/shop/products/specs.csv') }]}
>
	<SpecCsvImport
		{data}
		{form}
		{backHref}
		backLabel={m.shop_admin_products()}
		valueColumn={m.shop_spec_csv_col_value()}
		helpMatch={m.shop_spec_csv_help_match()}
		doneText={(r) =>
			m.shop_spec_csv_done({
				values: String(r.values),
				families: String(r.families),
				products: String(r.products)
			})}
	/>
</Page>
