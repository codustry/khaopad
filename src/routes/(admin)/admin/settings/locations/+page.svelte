<script lang="ts">
	/**
	 * Locations (#368, part 3): shops, warehouses, a market stall. The
	 * default location is where checkout reserves stock. A location that
	 * held stock can be switched off but not deleted. Read-only while
	 * Tonbab owns stock.
	 */
	import { resolve } from '$app/paths';
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { MapPin, Pencil, Plus, Star, Trash2 } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatNumber } from '$lib/i18n/format';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import {
		ActionMenu,
		Badge,
		Banner,
		Button,
		Card,
		FormField,
		List,
		Page,
		Stack,
		SwitchRow,
		TextInput
	} from '$lib/components/admin/kit';
	import { confirmAction, toast, type MenuAction } from '$lib/components/admin';
	import Modal from '$lib/components/admin/Modal.svelte';
	import { locationLabel } from '../../shop/inventory/labels';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type Loc = PageData['locations'][number];

	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const readOnly = $derived(Boolean(data.stockOwner));

	function addressLine(l: Loc): string {
		const a = l.address;
		return [a.line1, a.line2, a.district, a.province, a.postcode].filter(Boolean).join(', ');
	}

	// ── Add / edit ──────────────────────────────────────────────────
	let editOpen = $state(false);
	let editing = $state<Loc | null>(null);
	let saving = $state(false);
	let formError = $state<string | null>(null);
	let fields = $state({
		name: '',
		line1: '',
		line2: '',
		district: '',
		province: '',
		postcode: '',
		phone: '',
		active: true,
		fulfilsOnline: true,
		isDefault: false
	});

	function openEdit(l: Loc | null) {
		editing = l;
		formError = null;
		fields = {
			name: l ? locationLabel(l) : '',
			line1: l?.address.line1 ?? '',
			line2: l?.address.line2 ?? '',
			district: l?.address.district ?? '',
			province: l?.address.province ?? '',
			postcode: l?.address.postcode ?? '',
			phone: l?.address.phone ?? '',
			active: l?.active ?? true,
			fulfilsOnline: l?.fulfilsOnline ?? true,
			isDefault: l?.isDefault ?? false
		};
		editOpen = true;
	}

	const ERRORS: Record<string, () => string> = {
		name_required: m.loc_err_name_required,
		name_too_long: m.loc_err_name_too_long,
		name_taken: m.loc_err_name_taken,
		default_must_be_active: m.loc_err_default_active,
		default_must_fulfil: m.loc_err_default_fulfil,
		cannot_unset_default: m.loc_err_cannot_unset_default,
		not_found: m.loc_err_not_found,
		in_use: m.loc_err_in_use,
		managed: () => m.inv_err_managed({ app: data.stockOwner ?? 'Tonbab' })
	};
	const errorText = (code: unknown) => (ERRORS[String(code)] ?? m.admin_toast_error)();

	async function post(action: string, body: FormData) {
		const res = await fetch(action, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
		return deserialize(await res.text());
	}

	async function submitEdit(e: SubmitEvent) {
		e.preventDefault();
		if (saving) return;
		saving = true;
		formError = null;
		try {
			const body = new FormData(e.currentTarget as HTMLFormElement);
			if (editing) body.set('id', editing.id);
			const result = await post('?/save', body);
			if (result.type === 'failure') {
				formError = errorText(result.data?.error);
				return;
			}
			if (result.type !== 'success') {
				formError = m.admin_toast_error();
				return;
			}
			editOpen = false;
			toast.success(editing ? m.loc_saved() : m.loc_added());
			await invalidateAll();
		} catch {
			formError = m.admin_toast_error();
		} finally {
			saving = false;
		}
	}

	async function run(action: 'makeDefault' | 'remove', l: Loc, done: string) {
		const body = new FormData();
		body.set('id', l.id);
		try {
			const result = await post(`?/${action}`, body);
			if (result.type === 'failure') {
				toast.error(errorText(result.data?.error));
				return;
			}
			if (result.type !== 'success') {
				toast.error(m.admin_toast_error());
				return;
			}
			toast.success(done);
			await invalidateAll();
		} catch {
			toast.error(m.admin_toast_error());
		}
	}

	async function makeDefault(l: Loc) {
		const ok = await confirmAction({
			title: m.loc_make_default_title({ name: locationLabel(l) }),
			body: m.loc_make_default_body(),
			confirmLabel: m.loc_make_default()
		});
		if (ok) await run('makeDefault', l, m.loc_default_changed());
	}

	async function remove(l: Loc) {
		const ok = await confirmAction({
			title: m.loc_delete_title({ name: locationLabel(l) }),
			body: m.loc_delete_body(),
			confirmLabel: m.loc_delete(),
			tone: 'critical'
		});
		if (ok) await run('remove', l, m.loc_deleted());
	}

	function actions(l: Loc): MenuAction[] {
		const items: MenuAction[] = [{ label: m.loc_edit(), icon: Pencil, onSelect: () => openEdit(l) }];
		if (!l.isDefault && l.active && l.fulfilsOnline) {
			items.push({ label: m.loc_make_default(), icon: Star, onSelect: () => makeDefault(l) });
		}
		if (!l.isDefault) {
			items.push({ label: m.loc_delete(), icon: Trash2, tone: 'critical', onSelect: () => remove(l) });
		}
		return items;
	}
</script>

<svelte:head>
	<title>{m.loc_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.loc_title()}
	description={m.loc_intro()}
	width="narrow"
	backHref={resolve('/(admin)/admin/settings')}
	backLabel={m.cms_settings()}
	primaryAction={readOnly ? undefined : { label: m.loc_add(), icon: Plus, onSelect: () => openEdit(null) }}
>
	<Stack gap="section">
		{#if data.stockOwner}
			<Banner tone="info">{m.loc_managed_banner({ app: data.stockOwner })}</Banner>
		{/if}

		<Card title={m.loc_list_title()} description={m.loc_list_help()} flush>
			<List label={m.loc_list_title()}>
				{#each data.locations as l (l.id)}
					<li class="flex items-center gap-1 pe-2">
						<div class="flex min-h-[var(--admin-row-h)] min-w-0 flex-1 items-center gap-3 py-2.5 ps-[var(--admin-space-card)]">
							<span class="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-muted ink-subdued">
								<MapPin class="h-4 w-4" aria-hidden="true" />
							</span>
							<span class="min-w-0 flex-1">
								<span class="type-label block truncate">{locationLabel(l)}</span>
								{#if addressLine(l)}
									<span class="type-help block truncate ink-subdued">{addressLine(l)}</span>
								{/if}
								<span class="type-help block ink-subdued">
									{m.loc_stock_summary({ units: n(l.onHand), items: n(l.stocked) })}
								</span>
								<span class="mt-1 flex flex-wrap gap-1">
									{#if l.isDefault}
										<Badge status="default" tone="info" label={m.loc_badge_default()} />
									{/if}
									{#if !l.active}
										<Badge status="inactive" tone="neutral" label={m.loc_badge_inactive()} />
									{:else if !l.fulfilsOnline}
										<Badge status="pos" tone="neutral" label={m.loc_badge_no_online()} />
									{/if}
								</span>
							</span>
						</div>
						{#if !readOnly}
							<ActionMenu
								iconOnly
								variant="ghost"
								label={m.loc_actions({ name: locationLabel(l) })}
								items={actions(l)}
							/>
						{/if}
					</li>
				{/each}
			</List>
		</Card>
	</Stack>
</Page>

<Modal bind:open={editOpen} title={editing ? m.loc_edit_title({ name: locationLabel(editing) }) : m.loc_add()}>
	<form id="location-form" class="space-y-4" onsubmit={submitEdit} novalidate>
		{#if formError}
			<Banner tone="critical">{formError}</Banner>
		{/if}
		<FormField label={m.loc_name()} help={m.loc_name_help()} required>
			{#snippet control(a)}
				<TextInput id={a.id} aria-describedby={a.describedBy} name="name" maxlength={80} bind:value={fields.name} />
			{/snippet}
		</FormField>
		<FormField label={m.loc_line1()} optional>
			{#snippet control(a)}
				<TextInput id={a.id} aria-describedby={a.describedBy} name="line1" autocomplete="address-line1" bind:value={fields.line1} />
			{/snippet}
		</FormField>
		<FormField label={m.loc_line2()} optional>
			{#snippet control(a)}
				<TextInput id={a.id} aria-describedby={a.describedBy} name="line2" autocomplete="address-line2" bind:value={fields.line2} />
			{/snippet}
		</FormField>
		<div class="grid gap-4 sm:grid-cols-2">
			<FormField label={m.loc_district()} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} name="district" bind:value={fields.district} />
				{/snippet}
			</FormField>
			<FormField label={m.loc_province()} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} name="province" autocomplete="address-level1" bind:value={fields.province} />
				{/snippet}
			</FormField>
			<FormField label={m.loc_postcode()} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} name="postcode" inputmode="numeric" autocomplete="postal-code" bind:value={fields.postcode} />
				{/snippet}
			</FormField>
			<FormField label={m.loc_phone()} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} name="phone" type="tel" autocomplete="tel" bind:value={fields.phone} />
				{/snippet}
			</FormField>
		</div>
		<div class="divide-y divide-border rounded-md border border-border px-3">
			<SwitchRow
				id="loc-fulfils"
				name="fulfilsOnline"
				bind:checked={fields.fulfilsOnline}
				disabled={editing?.isDefault}
				label={m.loc_fulfils_online()}
				description={m.loc_fulfils_online_help()}
			/>
			<SwitchRow
				id="loc-active"
				name="active"
				bind:checked={fields.active}
				disabled={editing?.isDefault}
				label={m.loc_active()}
				description={m.loc_active_help()}
			/>
			{#if !editing?.isDefault}
				<SwitchRow
					id="loc-default"
					name="isDefault"
					bind:checked={fields.isDefault}
					label={m.loc_default()}
					description={m.loc_default_help()}
				/>
			{/if}
		</div>
		{#if editing?.isDefault}
			<!-- Disabled inputs post nothing; the default keeps these on. -->
			<input type="hidden" name="fulfilsOnline" value="on" />
			<input type="hidden" name="active" value="on" />
			<input type="hidden" name="isDefault" value="on" />
			<p class="type-help ink-subdued">{m.loc_default_locked()}</p>
		{/if}
	</form>
	{#snippet footer()}
		<Button variant="outline" onclick={() => (editOpen = false)}>{m.admin_cancel()}</Button>
		<Button type="submit" form="location-form" disabled={saving}>{m.loc_save()}</Button>
	{/snippet}
</Modal>
