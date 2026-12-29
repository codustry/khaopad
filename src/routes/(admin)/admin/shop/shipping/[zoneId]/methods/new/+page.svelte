<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { Banner, Page, SaveBar, Stack } from '$lib/components/admin/kit';
	import { DirtyState, guardUnsavedChanges } from '$lib/components/admin';
	import MethodForm from '../../../MethodForm.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let formEl = $state<HTMLFormElement | null>(null);
	const snapshot = () =>
		formEl ? JSON.stringify([...new FormData(formEl)].map(([k, v]) => [k, String(v)])) : '';
	const dirty = new DirtyState('');
	onMount(() => dirty.reset(snapshot()));
	guardUnsavedChanges(() => dirty.dirty, m.admin_unsaved_changes());
</script>

<svelte:head>
	<title>{m.shop_shipadm_add_method()} — {data.zone.name} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.shop_shipadm_add_method()}
	width="narrow"
	backHref={resolve('/(admin)/admin/shop/shipping/[zoneId]', { zoneId: data.zone.id })}
	backLabel={data.zone.name}
>
	<form
		id="method-form"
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
			{#key form}
				<MethodForm
					name={form?.values?.name ?? ''}
					rateType={form?.values?.rateType ?? 'flat'}
					active={form?.values?.active ?? true}
					minWeight={form?.values?.minWeight ?? ''}
					maxWeight={form?.values?.maxWeight ?? ''}
					minSubtotal={form?.values?.minSubtotal ?? ''}
					maxSubtotal={form?.values?.maxSubtotal ?? ''}
					rates={form?.values?.rates ?? []}
					errors={form?.errors ?? {}}
				/>
			{/key}
		</Stack>
		<SaveBar
			dirty={dirty.dirty}
			alwaysVisible
			saving={dirty.saving}
			formId="method-form"
			saveLabel={m.shop_shipadm_create_method()}
		/>
	</form>
</Page>
