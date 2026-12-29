<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { Trash2 } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { Badge, Banner, Page, SaveBar, Stack } from '$lib/components/admin/kit';
	import { confirmAction, DirtyState, guardUnsavedChanges, toast } from '$lib/components/admin';
	import MethodForm from '../../../MethodForm.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const values = $derived(form && 'values' in form ? form.values : null);
	const errors = $derived(form && 'errors' in form ? (form.errors ?? {}) : {});

	let formEl = $state<HTMLFormElement | null>(null);
	let deleteForm = $state<HTMLFormElement | null>(null);
	const snapshot = () =>
		formEl ? JSON.stringify([...new FormData(formEl)].map(([k, v]) => [k, String(v)])) : '';
	const dirty = new DirtyState('');
	onMount(() => dirty.reset(snapshot()));
	guardUnsavedChanges(() => dirty.dirty, m.admin_unsaved_changes());

	async function remove() {
		const ok = await confirmAction({
			title: m.shop_shipadm_delete_method_title({ name: data.method.name }),
			body: m.shop_shipadm_delete_method_body(),
			confirmLabel: m.cms_delete(),
			tone: 'critical'
		});
		if (ok) {
			dirty.reset(snapshot());
			deleteForm?.requestSubmit();
		}
	}
</script>

<svelte:head>
	<title>{data.method.name} — {data.zone.name} — {adminBrand()}</title>
</svelte:head>

<form bind:this={deleteForm} method="POST" action="?/delete" class="hidden" use:enhance></form>

<Page
	title={data.method.name}
	width="narrow"
	backHref={resolve('/(admin)/admin/shop/shipping/[zoneId]', { zoneId: data.zone.id })}
	backLabel={data.zone.name}
	moreActions={[{ label: m.cms_delete(), onSelect: remove, icon: Trash2, tone: 'critical' }]}
>
	{#snippet titleMeta()}
		<Badge
			status={data.method.active ? 'active' : 'draft'}
			label={data.method.active ? m.shop_shipadm_on() : m.shop_shipadm_off()}
			tone={data.method.active ? 'success' : 'neutral'}
		/>
	{/snippet}
	<form
		id="method-form"
		method="POST"
		action="?/save"
		bind:this={formEl}
		oninput={() => dirty.update(snapshot())}
		onchange={() => dirty.update(snapshot())}
		use:enhance={() => {
			dirty.beginSave();
			return async ({ result, update }) => {
				await update({ reset: false });
				if (result.type === 'success') {
					await tick();
					dirty.commit(snapshot());
					toast.success(m.shop_shipadm_saved());
				} else {
					dirty.abortSave();
				}
			};
		}}
	>
		<Stack gap="section">
			{#if values}
				<Banner tone="critical">{m.shop_shipadm_fix_errors()}</Banner>
			{/if}
			{#key form}
				<MethodForm
					name={values?.name ?? data.method.name}
					rateType={values?.rateType ?? data.method.rateType}
					active={values?.active ?? data.method.active}
					minWeight={values?.minWeight ?? data.method.minWeight}
					maxWeight={values?.maxWeight ?? data.method.maxWeight}
					minSubtotal={values?.minSubtotal ?? data.method.minSubtotal}
					maxSubtotal={values?.maxSubtotal ?? data.method.maxSubtotal}
					rates={values?.rates ?? data.method.rates}
					{errors}
				/>
			{/key}
		</Stack>
		<SaveBar dirty={dirty.dirty} saving={dirty.saving} formId="method-form" />
	</form>
</Page>
