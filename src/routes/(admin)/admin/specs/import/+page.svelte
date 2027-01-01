<script lang="ts">
	/**
	 * Spec values import for registry entries (#386), matched by content
	 * type + entry slug. Same steps and preview as the shop product import.
	 */
	import { resolve } from '$app/paths';
	import { Download } from '@lucide/svelte';
	import { Page } from '$lib/components/admin/kit';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import SpecCsvImport from '$lib/components/admin/specs/SpecCsvImport.svelte';
	import * as m from '$lib/paraglide/messages';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const backHref = resolve('/(admin)/admin/specs');
</script>

<svelte:head>
	<title>{m.admin_spec_csv_entries_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.admin_spec_csv_entries_title()}
	width="default"
	description={m.admin_spec_csv_entries_desc()}
	{backHref}
	backLabel={m.admin_reg_specs_link()}
	secondaryActions={[{ label: m.shop_spec_csv_download(), icon: Download, href: resolve('/(admin)/admin/specs/entries.csv') }]}
>
	<SpecCsvImport
		{data}
		{form}
		{backHref}
		backLabel={m.admin_reg_specs_link()}
		valueColumn={m.admin_spec_csv_col_entry_value()}
		helpMatch={m.admin_spec_csv_help_match_entries()}
		doneText={(r) =>
			m.admin_spec_csv_entries_done({
				values: String(r.values),
				families: String(r.families),
				entries: String(r.products)
			})}
	/>
</Page>
