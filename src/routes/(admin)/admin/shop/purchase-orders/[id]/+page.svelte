<script lang="ts">
	/**
	 * One purchase order (#368, part 4). A draft is the form; an open
	 * order shows its lines with what has arrived, and Receive books stock
	 * in (all or part). Read-only while Tonbab owns stock.
	 */
	import { resolve } from '$app/paths';
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { Ban, CircleCheck, PackageCheck, Pencil, Printer, Send, Trash2 } from '@lucide/svelte';
	import {
		Badge,
		Banner,
		Button,
		Card,
		DescriptionList,
		FormField,
		Page,
		ResourceLayout,
		TextInput,
		Textarea
	} from '$lib/components/admin/kit';
	import { confirmAction, toast, type MenuAction } from '$lib/components/admin';
	import Modal from '$lib/components/admin/Modal.svelte';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDate, formatDateTime, formatMoney, formatNumber } from '$lib/i18n/format';
	import { locationLabel } from '../../inventory/labels';
	import { poStatus, purchasingError } from '../labels';
	import PurchaseOrderForm from '../PurchaseOrderForm.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const po = $derived(data.po);
	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const readOnly = $derived(Boolean(data.stockOwner));
	const status = $derived(poStatus(po.status));
	const isDraft = $derived(po.status === 'draft');
	const canReceive = $derived(!readOnly && (po.status === 'ordered' || po.status === 'partial'));
	const money = (s: number | null) => (s === null ? '—' : formatMoney(s, locale));
	let saving = $state(false);
	let busy = $state(false);

	async function post(action: string, body: FormData) {
		const res = await fetch(action, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
		return deserialize(await res.text());
	}

	async function run(action: string, body: FormData, done: string): Promise<boolean> {
		if (busy) return false;
		busy = true;
		try {
			const result = await post(action, body);
			if (result.type === 'redirect') {
				toast.success(done);
				window.location.assign(result.location);
				return true;
			}
			if (result.type !== 'success') {
				toast.error(purchasingError(result.type === 'failure' ? result.data?.error : null, data.stockOwner));
				return false;
			}
			toast.success(done);
			await invalidateAll();
			return true;
		} catch {
			toast.error(m.admin_toast_error());
			return false;
		} finally {
			busy = false;
		}
	}

	function transition(to: 'ordered' | 'closed' | 'cancelled', done: string) {
		const body = new FormData();
		body.set('to', to);
		return run('?/transition', body, done);
	}

	/** A draft's form may have unsaved edits: save, then mark as ordered. */
	async function markOrdered() {
		const form = document.getElementById('po-form') as HTMLFormElement | null;
		if (form) {
			busy = true;
			try {
				const saved = await post('?/save', new FormData(form));
				if (saved.type !== 'success') {
					toast.error(purchasingError(saved.type === 'failure' ? saved.data?.error : null, data.stockOwner));
					return;
				}
			} finally {
				busy = false;
			}
		}
		const ok = await confirmAction({
			title: m.po_order_title({ number: po.number }),
			body: m.po_order_body(),
			confirmLabel: m.po_mark_ordered()
		});
		if (ok) await transition('ordered', m.po_ordered_done());
		else await invalidateAll();
	}

	async function closeOrder() {
		const ok = await confirmAction({
			title: m.po_close_title({ number: po.number }),
			body: m.po_close_body(),
			confirmLabel: m.po_close()
		});
		if (ok) await transition('closed', m.po_closed_done());
	}

	async function cancelOrder() {
		const ok = await confirmAction({
			title: m.po_cancel_title({ number: po.number }),
			body: m.po_cancel_body(),
			confirmLabel: m.po_cancel(),
			tone: 'critical'
		});
		if (ok) await transition('cancelled', m.po_cancelled_done());
	}

	async function removeDraft() {
		const ok = await confirmAction({
			title: m.po_delete_title({ number: po.number }),
			body: m.po_delete_body(),
			confirmLabel: m.po_delete(),
			tone: 'critical'
		});
		if (ok) await run('?/remove', new FormData(), m.po_deleted());
	}

	// ── Receive ─────────────────────────────────────────────────────
	let receiveOpen = $state(false);
	let receiveQty = $state<Record<string, string>>({});
	let receiveNote = $state('');
	let receiveError = $state<string | null>(null);
	const remaining = (l: PageData['po']['lines'][number]) => l.qtyOrdered - l.qtyReceived;

	function openReceive() {
		receiveQty = Object.fromEntries(po.lines.map((l) => [l.id, String(remaining(l))]));
		receiveNote = '';
		receiveError = null;
		receiveOpen = true;
	}
	const receiveUnits = $derived(
		Object.values(receiveQty).reduce((a, v) => a + (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0), 0)
	);

	async function submitReceive(e: SubmitEvent) {
		e.preventDefault();
		receiveError = null;
		const lines = po.lines
			.filter((l) => remaining(l) > 0)
			.map((l) => ({ lineId: l.id, qty: Number((receiveQty[l.id] ?? '0').trim() || '0') }));
		if (lines.some((l) => !Number.isInteger(l.qty) || l.qty < 0)) {
			receiveError = m.po_err_bad_line();
			return;
		}
		const body = new FormData();
		body.set('lines', JSON.stringify(lines));
		body.set('note', receiveNote);
		busy = true;
		try {
			const result = await post('?/receive', body);
			if (result.type !== 'success') {
				receiveError = purchasingError(result.type === 'failure' ? result.data?.error : null, data.stockOwner);
				return;
			}
			receiveOpen = false;
			toast.success(m.po_received_done({ count: n((result.data as { units: number }).units) }));
			await invalidateAll();
		} catch {
			receiveError = m.admin_toast_error();
		} finally {
			busy = false;
		}
	}

	// ── Details of an open order ────────────────────────────────────
	let detailsOpen = $state(false);
	let expectedAt = $state('');
	let reference = $state('');
	let notes = $state('');
	function openDetails() {
		expectedAt = po.expectedAt ?? '';
		reference = po.reference ?? '';
		notes = po.notes ?? '';
		detailsOpen = true;
	}
	async function submitDetails(e: SubmitEvent) {
		e.preventDefault();
		const body = new FormData();
		body.set('expectedAt', expectedAt);
		body.set('reference', reference);
		body.set('notes', notes);
		body.set('lines', '[]');
		if (await run('?/save', body, m.po_saved())) detailsOpen = false;
	}

	const primary = $derived.by(() => {
		if (readOnly) return undefined;
		if (isDraft)
			return { label: m.po_mark_ordered(), icon: Send, onSelect: markOrdered, loading: busy || saving, loadingLabel: m.po_saving() };
		if (canReceive) return { label: m.po_receive(), icon: PackageCheck, onSelect: openReceive };
		return undefined;
	});

	const secondary = $derived.by<MenuAction[]>(() => {
		const items: MenuAction[] = [];
		if (!readOnly && isDraft)
			items.push({
				label: m.po_save_draft(),
				onSelect: () => (document.getElementById('po-form') as HTMLFormElement | null)?.requestSubmit()
			});
		items.push({
			label: m.po_print(),
			icon: Printer,
			href: resolve('/(admin)/admin/shop/purchase-orders/[id]/print', { id: po.id }),
			external: true
		});
		return items;
	});

	const more = $derived.by<MenuAction[]>(() => {
		if (readOnly) return [];
		const items: MenuAction[] = [];
		if (canReceive) items.push({ label: m.po_edit_details(), icon: Pencil, onSelect: openDetails });
		if (data.transitions.includes('closed')) items.push({ label: m.po_close(), icon: CircleCheck, onSelect: closeOrder });
		if (data.transitions.includes('cancelled') && po.unitsReceived === 0)
			items.push({ label: m.po_cancel(), icon: Ban, tone: 'critical', onSelect: cancelOrder });
		if (isDraft) items.push({ label: m.po_delete(), icon: Trash2, tone: 'critical', onSelect: removeDraft });
		return items;
	});

	const supplierItems = $derived.by(() => {
		const s = data.supplier;
		if (!s) return [];
		const addr = [s.address.line1, s.address.line2, s.address.district, s.address.province, s.address.postcode]
			.filter(Boolean)
			.join(', ');
		return [
			...(s.taxId ? [{ term: m.sup_tax_id(), value: `${s.taxId} · ${s.branch === '00000' || !s.branch ? m.sup_head_office() : m.sup_branch_code({ code: s.branch })}` }] : []),
			...(s.contactName || s.phone || s.email
				? [{ term: m.sup_contact(), value: [s.contactName, s.phone, s.email].filter(Boolean).join(' · ') }]
				: []),
			...(addr ? [{ term: m.sup_address(), value: addr }] : []),
			...(s.paymentTerms ? [{ term: m.sup_payment_terms(), value: s.paymentTerms }] : [])
		];
	});
</script>

{#snippet meta()}
	<Badge status={po.status} label={status.label} tone={status.tone} progress={status.progress} />
{/snippet}

<svelte:head>
	<title>{po.number} — {adminBrand()}</title>
</svelte:head>

<Page
	title={po.number}
	titleMeta={meta}
	width="default"
	backHref={resolve('/(admin)/admin/shop/purchase-orders')}
	backLabel={m.po_title()}
	primaryAction={primary}
	secondaryActions={secondary}
	moreActions={more}
>
	{#if data.stockOwner}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.po_managed_banner({ app: data.stockOwner })}</Banner>
		</div>
	{/if}

	{#if isDraft && !readOnly}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.po_draft_banner()}</Banner>
		</div>
		<PurchaseOrderForm
			suppliers={data.suppliers}
			locations={data.locations}
			variants={data.variants}
			stockOwner={data.stockOwner}
			initial={{
				supplierId: po.supplierId ?? '',
				locationId: po.locationId,
				expectedAt: po.expectedAt ?? '',
				reference: po.reference ?? '',
				notes: po.notes ?? '',
				lines: po.lines.map((l) => ({
					variantId: l.variantId,
					qty: l.qtyOrdered,
					unitCostSatang: l.unitCostSatang,
					title: l.title,
					sku: l.sku
				}))
			}}
			onSaving={(s) => (saving = s)}
		/>
	{:else}
		<ResourceLayout>
			{#snippet main()}
				<Card title={m.po_lines_title()} flush>
					<ul class="divide-y divide-border">
						{#each po.lines as l (l.id)}
							<li class="flex items-start justify-between gap-3 px-[var(--admin-space-card)] py-3">
								<span class="min-w-0">
									{#if l.productId}
										<a class="type-body block truncate font-medium underline-offset-2 hover:underline" href={resolve('/(admin)/admin/shop/products/[id]', { id: l.productId })}>{l.title}</a>
									{:else}
										<span class="type-body block truncate font-medium">{l.title}</span>
									{/if}
									<span class="type-caption block text-muted-foreground">
										{l.sku ?? '—'} · {m.po_unit_cost_each({ amount: money(l.unitCostSatang) })}
									</span>
								</span>
								<span class="shrink-0 text-right">
									<span class="type-body block tabular-nums {l.qtyReceived >= l.qtyOrdered ? 'text-[color:var(--admin-success-text)]' : ''}">
										{m.po_received_of({ received: n(l.qtyReceived), ordered: n(l.qtyOrdered) })}
									</span>
									<span class="type-caption block text-muted-foreground tabular-nums">
										{l.unitCostSatang === null ? '—' : money(l.unitCostSatang * l.qtyOrdered)}
									</span>
								</span>
							</li>
						{/each}
					</ul>
					{#snippet footer()}
						<div class="flex flex-wrap justify-end gap-x-6 gap-y-1 type-body">
							<span class="text-muted-foreground">{m.po_received_of({ received: n(po.unitsReceived), ordered: n(po.unitsOrdered) })}</span>
							<span class="font-semibold tabular-nums">{m.po_total_cost({ amount: money(po.totalSatang) })}</span>
						</div>
					{/snippet}
				</Card>

				<Card title={m.po_receipts_title()}>
					{#if po.receipts.length === 0}
						<p class="type-body text-muted-foreground">{m.po_receipts_empty()}</p>
					{:else}
						<ol class="divide-y divide-border">
							{#each po.receipts as r (r.id)}
								<li class="flex items-start justify-between gap-3 py-2.5">
									<span class="min-w-0">
										<span class="type-body block">{m.po_receipt_line({ count: n(r.units) })}</span>
										<span class="type-caption block text-muted-foreground">
											{[formatDateTime(r.createdAt, locale), r.actorName ? m.inv_history_by({ name: r.actorName }) : null].filter(Boolean).join(' · ')}
										</span>
										{#if r.note}<span class="type-caption block break-words text-muted-foreground">{r.note}</span>{/if}
									</span>
								</li>
							{/each}
						</ol>
					{/if}
				</Card>
			{/snippet}
			{#snippet aside()}
				<Card title={m.po_supplier_title()}>
					<p class="type-body font-medium">{po.supplierName ?? m.po_no_supplier()}</p>
					{#if supplierItems.length}
						<DescriptionList class="mt-3" items={supplierItems} />
					{/if}
				</Card>
				<Card title={m.po_details_title()}>
					<DescriptionList
						items={[
							{ term: m.po_destination_title(), value: locationLabel({ id: po.locationId, name: po.locationName }) },
							{ term: m.po_expected(), value: po.expectedAt ? formatDate(po.expectedAt, locale) : null },
							{ term: m.po_reference(), value: po.reference },
							{ term: m.po_ordered_at(), value: po.orderedAt ? formatDate(po.orderedAt, locale) : null },
							...(po.receivedAt ? [{ term: m.po_received_at(), value: formatDate(po.receivedAt, locale) }] : []),
							...(po.closedAt ? [{ term: m.po_closed_at(), value: formatDate(po.closedAt, locale) }] : []),
							...(po.cancelledAt ? [{ term: m.po_cancelled_at(), value: formatDate(po.cancelledAt, locale) }] : []),
							{ term: m.po_cost_title(), value: po.currency === 'THB' ? (data.costMethod === 'last' ? m.po_cost_last() : m.po_cost_average()) : m.po_cost_other_currency({ currency: po.currency }) }
						]}
					/>
					{#if po.notes}
						<p class="type-body mt-3 whitespace-pre-line break-words">{po.notes}</p>
					{/if}
				</Card>
			{/snippet}
		</ResourceLayout>
	{/if}
</Page>

<Modal bind:open={receiveOpen} title={m.po_receive_title({ number: po.number })} description={m.po_receive_help({ location: locationLabel({ id: po.locationId, name: po.locationName }) })}>
	<form id="po-receive" class="space-y-4" onsubmit={submitReceive} novalidate>
		{#if receiveError}
			<Banner tone="critical">{receiveError}</Banner>
		{/if}
		<ul class="divide-y divide-border">
			{#each po.lines.filter((l) => remaining(l) > 0) as l (l.id)}
				<li class="flex items-center justify-between gap-3 py-2.5">
					<span class="min-w-0">
						<span class="type-body block truncate">{l.title}</span>
						<span class="type-caption block text-muted-foreground">
							{m.po_still_to_come({ count: n(remaining(l)) })}{#if l.sku} · {l.sku}{/if}
						</span>
					</span>
					<span class="w-24 shrink-0">
						<TextInput
							inputmode="numeric"
							autocomplete="off"
							aria-label={m.po_receive_qty_for({ name: l.title })}
							bind:value={receiveQty[l.id]}
						/>
					</span>
				</li>
			{/each}
		</ul>
		<div class="flex flex-wrap gap-2">
			<Button type="button" variant="outline" size="sm" onclick={() => (receiveQty = Object.fromEntries(po.lines.map((l) => [l.id, String(remaining(l))])))}>
				{m.po_receive_fill_all()}
			</Button>
			<Button type="button" variant="ghost" size="sm" onclick={() => (receiveQty = Object.fromEntries(po.lines.map((l) => [l.id, '0'])))}>
				{m.po_receive_clear()}
			</Button>
		</div>
		<FormField label={m.inv_note()} optional>
			{#snippet control(a)}
				<Textarea id={a.id} aria-describedby={a.describedBy} rows={2} maxlength={500} bind:value={receiveNote} />
			{/snippet}
		</FormField>
	</form>
	{#snippet footer()}
		<Button variant="outline" onclick={() => (receiveOpen = false)}>{m.admin_cancel()}</Button>
		<Button type="submit" form="po-receive" disabled={busy || receiveUnits === 0}>{m.po_receive_units({ count: n(receiveUnits) })}</Button>
	{/snippet}
</Modal>

<Modal bind:open={detailsOpen} title={m.po_edit_details()}>
	<form id="po-details" class="space-y-4" onsubmit={submitDetails} novalidate>
		<FormField label={m.po_expected()} optional>
			{#snippet control(a)}
				<TextInput id={a.id} aria-describedby={a.describedBy} type="date" bind:value={expectedAt} />
			{/snippet}
		</FormField>
		<FormField label={m.po_reference()} help={m.po_reference_help()} optional>
			{#snippet control(a)}
				<TextInput id={a.id} aria-describedby={a.describedBy} maxlength={120} bind:value={reference} />
			{/snippet}
		</FormField>
		<FormField label={m.po_notes()} optional>
			{#snippet control(a)}
				<Textarea id={a.id} aria-describedby={a.describedBy} rows={3} maxlength={2000} bind:value={notes} />
			{/snippet}
		</FormField>
	</form>
	{#snippet footer()}
		<Button variant="outline" onclick={() => (detailsOpen = false)}>{m.admin_cancel()}</Button>
		<Button type="submit" form="po-details" disabled={busy}>{m.po_save()}</Button>
	{/snippet}
</Modal>
