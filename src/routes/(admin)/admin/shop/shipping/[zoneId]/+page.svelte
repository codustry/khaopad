<script lang="ts">
	/**
	 * One shipping zone (#172): name and countries (one form, one SaveBar)
	 * and its methods in checkout order. Method rows act at once (turn
	 * on/off, move, delete), like list row actions elsewhere.
	 */
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { ArrowDown, ArrowUp, Plus, Power, Trash2, Truck } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import {
		ActionMenu,
		Badge,
		Banner,
		Button,
		Card,
		EmptyState,
		LinkAction,
		List,
		Page,
		SaveBar,
		Stack
	} from '$lib/components/admin/kit';
	import {
		confirmAction,
		DirtyState,
		guardUnsavedChanges,
		submitAction,
		toast
	} from '$lib/components/admin';
	import ZoneFields from '../ZoneFields.svelte';
	import { rateSummary, rateTypeLabel } from '../rate-summary';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const locale = getLocale();

	const errors = $derived(form && 'errors' in form ? (form.errors ?? {}) : {});
	const values = $derived(form && 'values' in form ? form.values : null);

	let formEl = $state<HTMLFormElement | null>(null);
	let deleteForm = $state<HTMLFormElement | null>(null);
	const snapshot = () =>
		formEl ? JSON.stringify([...new FormData(formEl)].map(([k, v]) => [k, String(v)])) : '';
	const dirty = new DirtyState('');
	onMount(() => dirty.reset(snapshot()));
	guardUnsavedChanges(() => dirty.dirty, m.admin_unsaved_changes());

	async function run(action: string, fields: Record<string, string>, done?: string) {
		try {
			await submitAction(action, fields);
			if (done) toast.success(done);
		} catch {
			toast.error(m.shop_shipadm_action_failed());
		}
	}

	async function removeMethod(id: string, name: string) {
		const ok = await confirmAction({
			title: m.shop_shipadm_delete_method_title({ name }),
			body: m.shop_shipadm_delete_method_body(),
			confirmLabel: m.cms_delete(),
			tone: 'critical'
		});
		if (ok) await run('?/deleteMethod', { id }, m.shop_shipadm_method_deleted());
	}

	async function removeZone() {
		const ok = await confirmAction({
			title: m.shop_shipadm_delete_zone_title({ name: data.zone.name }),
			body: m.shop_shipadm_delete_zone_body(),
			confirmLabel: m.cms_delete(),
			tone: 'critical'
		});
		if (ok) deleteForm?.requestSubmit();
	}

	const created = $derived(page.url.searchParams.get('created') === '1');
	const methodFlash = $derived(page.url.searchParams.get('method'));
</script>

<svelte:head>
	<title>{data.zone.name} — {m.shop_shipadm_title()} — {adminBrand()}</title>
</svelte:head>

<form bind:this={deleteForm} method="POST" action="?/deleteZone" class="hidden" use:enhance></form>

<Page
	title={data.zone.name}
	width="narrow"
	backHref={resolve('/(admin)/admin/shop/shipping')}
	backLabel={m.shop_shipadm_title()}
	primaryAction={{
		label: m.shop_shipadm_add_method(),
		href: resolve('/(admin)/admin/shop/shipping/[zoneId]/methods/new', { zoneId: data.zone.id }),
		icon: Plus
	}}
	moreActions={[
		{ label: m.shop_shipadm_delete_zone(), onSelect: removeZone, icon: Trash2, tone: 'critical' }
	]}
>
	<Stack gap="section">
		{#if created && !form}
			<Banner tone="success">{m.shop_shipadm_zone_created()}</Banner>
		{:else if methodFlash === 'created' && !form}
			<Banner tone="success">{m.shop_shipadm_method_created()}</Banner>
		{:else if methodFlash === 'deleted' && !form}
			<Banner tone="success">{m.shop_shipadm_method_deleted()}</Banner>
		{/if}
		{#if data.issue === 'no_active_methods'}
			<Banner tone="critical" title={m.shop_shipadm_issue_no_methods()}>
				{m.shop_shipadm_issue_no_methods_body()}
			</Banner>
		{:else if data.issue === 'only_free_over'}
			<Banner tone="attention" title={m.shop_shipadm_issue_free_only()}>
				{m.shop_shipadm_issue_free_only_body()}
			</Banner>
		{/if}
		{#if form && 'errors' in form && form.errors}
			<Banner tone="critical">{m.shop_shipadm_fix_errors()}</Banner>
		{/if}

		<form
			id="zone-form"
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
						dirty.commit(snapshot());
						toast.success(m.shop_shipadm_saved());
					} else {
						dirty.abortSave();
					}
				};
			}}
		>
			{#key data.zone}
				<ZoneFields
					name={values?.name ?? data.zone.name}
					countries={values?.countries ?? data.zone.countries}
					restOfWorld={values?.restOfWorld ?? data.zone.restOfWorld}
					{errors}
				/>
			{/key}
		</form>

		<Card title={m.shop_shipadm_methods()} description={m.shop_shipadm_methods_help()} flush>
			{#if data.methods.length === 0}
				<EmptyState
					class="border-0"
					icon={Truck}
					title={m.shop_shipadm_methods_empty()}
					description={m.shop_shipadm_methods_empty_body()}
				>
					{#snippet action()}
						<Button
							href={resolve('/(admin)/admin/shop/shipping/[zoneId]/methods/new', {
								zoneId: data.zone.id
							})}
						>
							<Plus class="h-4 w-4" aria-hidden="true" />
							{m.shop_shipadm_add_method()}
						</Button>
					{/snippet}
				</EmptyState>
			{:else}
				<List label={m.shop_shipadm_methods()}>
					{#each data.methods as method, i (method.id)}
						<li class="flex items-center gap-1 pe-2">
							<a
								href={resolve('/(admin)/admin/shop/shipping/[zoneId]/methods/[methodId]', {
									zoneId: data.zone.id,
									methodId: method.id
								})}
								class="flex min-h-[var(--admin-row-h)] min-w-0 flex-1 items-center gap-3 py-2.5 ps-[var(--admin-space-card)] transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
							>
								<span class="min-w-0 flex-1">
									<span class="type-label block truncate">{method.name}</span>
									<span class="type-help block ink-subdued">
										{rateTypeLabel(method.rateType)} · {rateSummary(method.rateType, method.rates, locale)}
									</span>
								</span>
								<Badge
									status={method.active ? 'active' : 'draft'}
									label={method.active ? m.shop_shipadm_on() : m.shop_shipadm_off()}
									tone={method.active ? 'success' : 'neutral'}
								/>
							</a>
							<ActionMenu
								iconOnly
								variant="ghost"
								label={m.shop_shipadm_method_actions({ name: method.name })}
								items={[
									{
										label: method.active ? m.shop_shipadm_turn_off() : m.shop_shipadm_turn_on(),
										icon: Power,
										onSelect: () =>
											run('?/toggleMethod', { id: method.id, active: String(!method.active) })
									},
									...(data.methods.length > 1
										? [
												{
													label: m.shop_shipadm_move_up(),
													icon: ArrowUp,
													disabled: i === 0,
													onSelect: () => run('?/moveMethod', { id: method.id, direction: 'up' })
												},
												{
													label: m.shop_shipadm_move_down(),
													icon: ArrowDown,
													disabled: i === data.methods.length - 1,
													onSelect: () => run('?/moveMethod', { id: method.id, direction: 'down' })
												}
											]
										: []),
									{
										label: m.cms_delete(),
										icon: Trash2,
										tone: 'critical' as const,
										onSelect: () => removeMethod(method.id, method.name)
									}
								]}
							/>
						</li>
					{/each}
				</List>
			{/if}
		</Card>

		<p class="type-help ink-subdued">
			{m.shop_shipadm_test_hint()}
			<LinkAction href={resolve('/(admin)/admin/shop/shipping')}>{m.shop_shipadm_tester()}</LinkAction>
		</p>
	</Stack>

	<SaveBar dirty={dirty.dirty} saving={dirty.saving} formId="zone-form" />
</Page>
