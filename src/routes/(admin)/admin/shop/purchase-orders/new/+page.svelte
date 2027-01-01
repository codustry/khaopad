<script lang="ts">
	/** New purchase order (#368, part 4): saved as a draft first. */
	import { resolve } from '$app/paths';
	import { Page } from '$lib/components/admin/kit';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import PurchaseOrderForm from '../PurchaseOrderForm.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let saving = $state(false);
</script>

<svelte:head>
	<title>{m.po_new_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.po_new_title()}
	width="default"
	backHref={resolve('/(admin)/admin/shop/purchase-orders')}
	backLabel={m.po_title()}
	primaryAction={{
		label: m.po_save_draft(),
		loading: saving,
		loadingLabel: m.po_saving(),
		onSelect: () => (document.getElementById('po-form') as HTMLFormElement | null)?.requestSubmit()
	}}
>
	<PurchaseOrderForm
		suppliers={data.suppliers}
		locations={data.locations}
		variants={data.variants}
		initial={data.initial}
		onSaving={(s) => (saving = s)}
	/>
</Page>
