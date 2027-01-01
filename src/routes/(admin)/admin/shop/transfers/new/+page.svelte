<script lang="ts">
	/** New transfer (#368, part 5): saved as a draft first. */
	import { resolve } from '$app/paths';
	import { Page } from '$lib/components/admin/kit';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import TransferForm from '../TransferForm.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let saving = $state(false);
</script>

<svelte:head>
	<title>{m.tr_new_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.tr_new_title()}
	width="default"
	backHref={resolve('/(admin)/admin/shop/transfers')}
	backLabel={m.tr_title()}
	primaryAction={{
		label: m.po_save_draft(),
		loading: saving,
		loadingLabel: m.po_saving(),
		onSelect: () => (document.getElementById('transfer-form') as HTMLFormElement | null)?.requestSubmit()
	}}
>
	<TransferForm locations={data.locations} variants={data.variants} available={data.available} initial={data.initial} onSaving={(s) => (saving = s)} />
</Page>
