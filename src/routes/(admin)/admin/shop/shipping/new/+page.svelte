<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { Banner, Page, SaveBar, Stack } from '$lib/components/admin/kit';
	import { DirtyState, guardUnsavedChanges } from '$lib/components/admin';
	import ZoneFields from '../ZoneFields.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const errors = $derived(form?.errors ?? {});
	let formEl = $state<HTMLFormElement | null>(null);
	const snapshot = () =>
		formEl ? JSON.stringify([...new FormData(formEl)].map(([k, v]) => [k, String(v)])) : '';
	// A new zone can always be saved: the bar shows from the start.
	const dirty = new DirtyState('');
	onMount(() => dirty.reset(snapshot()));
	guardUnsavedChanges(() => dirty.dirty, m.admin_unsaved_changes());
</script>

<svelte:head>
	<title>{m.shop_shipadm_add_zone()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.shop_shipadm_add_zone()}
	width="narrow"
	backHref={resolve('/(admin)/admin/shop/shipping')}
	backLabel={m.shop_shipadm_title()}
>
	<form
		id="zone-form"
		method="POST"
		bind:this={formEl}
		oninput={() => dirty.update(snapshot())}
		onchange={() => dirty.update(snapshot())}
		use:enhance={() => {
			dirty.beginSave();
			return async ({ result, update }) => {
				if (result.type === 'redirect') dirty.commit(snapshot());
				else dirty.abortSave();
				await update({ reset: false });
			};
		}}
	>
		<Stack gap="section">
			{#if form?.errors}
				<Banner tone="critical">{m.shop_shipadm_fix_errors()}</Banner>
			{/if}
			<ZoneFields
				name={form?.values?.name ?? (data.firstZone && data.suggestTh ? m.shop_shipadm_default_zone() : '')}
				countries={form?.values?.countries ?? (data.suggestTh ? 'TH' : '')}
				restOfWorld={form?.values?.restOfWorld ?? false}
				{errors}
			/>
		</Stack>
		<SaveBar dirty={dirty.dirty} alwaysVisible saving={dirty.saving} formId="zone-form" saveLabel={m.shop_shipadm_create_zone()} />
	</form>
</Page>
