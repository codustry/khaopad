<script lang="ts">
	/**
	 * Suppliers (#368, part 4): who you buy stock from. Thai tax ID and
	 * branch as on a tax invoice, contact, address and payment terms. A
	 * supplier with purchase orders is switched off, not deleted.
	 * Read-only while Tonbab owns stock.
	 */
	import { resolve } from '$app/paths';
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { ClipboardList, Pencil, Plus, Trash2, Truck } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages';
	import { formatNumber } from '$lib/i18n/format';
	import { getLocale } from '$lib/paraglide/runtime';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import {
		ActionMenu,
		Badge,
		Banner,
		Button,
		Card,
		EmptyState,
		FormField,
		List,
		Page,
		Stack,
		SwitchRow,
		TextInput,
		Textarea
	} from '$lib/components/admin/kit';
	import { confirmAction, toast, type MenuAction } from '$lib/components/admin';
	import Modal from '$lib/components/admin/Modal.svelte';
	import { purchasingError } from '../purchase-orders/labels';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type Sup = PageData['suppliers'][number];

	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const readOnly = $derived(Boolean(data.stockOwner));

	const branchText = (b: string | null) => (!b || b === '00000' ? m.sup_head_office() : m.sup_branch_code({ code: b }));

	let editOpen = $state(false);
	let editing = $state<Sup | null>(null);
	let saving = $state(false);
	let formError = $state<string | null>(null);
	const empty = () => ({
		name: '',
		taxId: '',
		branch: '',
		contactName: '',
		email: '',
		phone: '',
		line1: '',
		line2: '',
		district: '',
		province: '',
		postcode: '',
		paymentTerms: '',
		notes: '',
		active: true
	});
	let fields = $state(empty());

	function openEdit(s: Sup | null) {
		editing = s;
		formError = null;
		fields = s
			? {
					name: s.name,
					taxId: s.taxId ?? '',
					branch: s.branch ?? '',
					contactName: s.contactName ?? '',
					email: s.email ?? '',
					phone: s.phone ?? '',
					line1: s.address.line1 ?? '',
					line2: s.address.line2 ?? '',
					district: s.address.district ?? '',
					province: s.address.province ?? '',
					postcode: s.address.postcode ?? '',
					paymentTerms: s.paymentTerms ?? '',
					notes: s.notes ?? '',
					active: s.active
				}
			: empty();
		editOpen = true;
	}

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
			if (result.type !== 'success') {
				formError = purchasingError(result.type === 'failure' ? result.data?.error : null, data.stockOwner);
				// The form scrolls inside the dialog: bring the message into view.
				document.getElementById('supplier-form')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
				return;
			}
			editOpen = false;
			toast.success(editing ? m.sup_saved() : m.sup_added());
			await invalidateAll();
		} catch {
			formError = m.admin_toast_error();
		} finally {
			saving = false;
		}
	}

	async function remove(s: Sup) {
		const ok = await confirmAction({
			title: m.sup_delete_title({ name: s.name }),
			body: m.sup_delete_body(),
			confirmLabel: m.sup_delete(),
			tone: 'critical'
		});
		if (!ok) return;
		const body = new FormData();
		body.set('id', s.id);
		const result = await post('?/remove', body);
		if (result.type !== 'success') {
			toast.error(purchasingError(result.type === 'failure' ? result.data?.error : null, data.stockOwner));
			return;
		}
		toast.success(m.sup_deleted());
		await invalidateAll();
	}

	function actions(s: Sup): MenuAction[] {
		const items: MenuAction[] = [
			{ label: m.sup_edit(), icon: Pencil, onSelect: () => openEdit(s) },
			{
				label: m.sup_view_orders(),
				icon: ClipboardList,
				href: `${resolve('/(admin)/admin/shop/purchase-orders')}?supplier=${encodeURIComponent(s.id)}`
			}
		];
		if (s.orders === 0) items.push({ label: m.sup_delete(), icon: Trash2, tone: 'critical', onSelect: () => remove(s) });
		return items;
	}
</script>

<svelte:head>
	<title>{m.sup_title()} — {adminBrand()}</title>
</svelte:head>

{#snippet addAction()}
	<Button onclick={() => openEdit(null)}>
		<Plus aria-hidden="true" />
		{m.sup_add()}
	</Button>
{/snippet}

<Page
	title={m.sup_title()}
	description={m.sup_intro()}
	width="narrow"
	backHref={resolve('/(admin)/admin/shop/purchase-orders')}
	backLabel={m.po_title()}
	primaryAction={readOnly ? undefined : { label: m.sup_add(), icon: Plus, onSelect: () => openEdit(null) }}
>
	<Stack gap="section">
		{#if data.stockOwner}
			<Banner tone="info">{m.po_managed_banner({ app: data.stockOwner })}</Banner>
		{/if}

		{#if data.suppliers.length === 0}
			<Card>
				<EmptyState icon={Truck} size="sm" title={m.sup_empty()} description={m.sup_empty_help()} action={readOnly ? undefined : addAction} />
			</Card>
		{:else}
			<Card title={m.sup_list_title()} flush>
				<List label={m.sup_list_title()}>
					{#each data.suppliers as s (s.id)}
						<li class="flex items-center gap-1 pe-2">
							<div class="flex min-h-[var(--admin-row-h)] min-w-0 flex-1 items-center gap-3 py-2.5 ps-[var(--admin-space-card)]">
								<span class="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-muted ink-subdued">
									<Truck class="h-4 w-4" aria-hidden="true" />
								</span>
								<span class="min-w-0 flex-1">
									<span class="type-label block truncate">{s.name}</span>
									{#if s.taxId}
										<span class="type-help block truncate ink-subdued">{m.sup_tax_line({ id: s.taxId, branch: branchText(s.branch) })}</span>
									{/if}
									{#if s.contactName || s.phone}
										<span class="type-help block truncate ink-subdued">{[s.contactName, s.phone].filter(Boolean).join(' · ')}</span>
									{/if}
									<span class="type-help block ink-subdued">
										{m.sup_order_summary({ count: n(s.orders), open: n(s.openOrders) })}{#if s.paymentTerms} · {s.paymentTerms}{/if}
									</span>
									{#if !s.active}
										<span class="mt-1 flex flex-wrap gap-1">
											<Badge status="inactive" tone="neutral" label={m.sup_badge_inactive()} />
										</span>
									{/if}
								</span>
							</div>
							{#if !readOnly}
								<ActionMenu iconOnly variant="ghost" label={m.sup_actions({ name: s.name })} items={actions(s)} />
							{/if}
						</li>
					{/each}
				</List>
			</Card>
		{/if}
	</Stack>
</Page>

<Modal bind:open={editOpen} title={editing ? m.sup_edit_title({ name: editing.name }) : m.sup_add()}>
	<form id="supplier-form" class="space-y-4" onsubmit={submitEdit} novalidate>
		{#if formError}
			<Banner tone="critical">{formError}</Banner>
		{/if}
		<FormField label={m.sup_name()} help={m.sup_name_help()} required>
			{#snippet control(a)}
				<TextInput id={a.id} aria-describedby={a.describedBy} name="name" maxlength={120} bind:value={fields.name} />
			{/snippet}
		</FormField>
		<div class="grid gap-4 sm:grid-cols-[1fr_9rem]">
			<FormField label={m.sup_tax_id()} help={m.sup_tax_id_help()} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} name="taxId" inputmode="numeric" maxlength={17} autocomplete="off" bind:value={fields.taxId} />
				{/snippet}
			</FormField>
			<FormField label={m.sup_branch()} help={m.sup_branch_help()} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} name="branch" inputmode="numeric" maxlength={5} placeholder="00000" autocomplete="off" bind:value={fields.branch} />
				{/snippet}
			</FormField>
		</div>
		<div class="grid gap-4 sm:grid-cols-2">
			<FormField label={m.sup_contact_name()} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} name="contactName" autocomplete="name" bind:value={fields.contactName} />
				{/snippet}
			</FormField>
			<FormField label={m.loc_phone()} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} name="phone" type="tel" autocomplete="tel" bind:value={fields.phone} />
				{/snippet}
			</FormField>
		</div>
		<FormField label={m.sup_email()} optional>
			{#snippet control(a)}
				<TextInput id={a.id} aria-describedby={a.describedBy} name="email" type="email" autocomplete="email" bind:value={fields.email} />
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
		<div class="grid gap-4 sm:grid-cols-3">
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
		</div>
		<FormField label={m.sup_payment_terms()} help={m.sup_payment_terms_help()} optional>
			{#snippet control(a)}
				<TextInput id={a.id} aria-describedby={a.describedBy} name="paymentTerms" maxlength={120} bind:value={fields.paymentTerms} />
			{/snippet}
		</FormField>
		<FormField label={m.po_notes()} optional>
			{#snippet control(a)}
				<Textarea id={a.id} aria-describedby={a.describedBy} name="notes" rows={2} maxlength={1000} bind:value={fields.notes} />
			{/snippet}
		</FormField>
		<div class="rounded-md border border-border px-3">
			<SwitchRow id="sup-active" name="active" bind:checked={fields.active} label={m.sup_active()} description={m.sup_active_help()} />
		</div>
	</form>
	{#snippet footer()}
		<Button variant="outline" onclick={() => (editOpen = false)}>{m.admin_cancel()}</Button>
		<Button type="submit" form="supplier-form" disabled={saving}>{m.po_save()}</Button>
	{/snippet}
</Modal>
