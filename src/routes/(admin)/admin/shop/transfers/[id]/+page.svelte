<script lang="ts">
	/**
	 * One transfer (#368, part 5). A draft is the form and ships from
	 * here; in transit it is received or cancelled. Each step asks first,
	 * and the button stays busy until the server answers, so a double tap
	 * can't send it twice. Read-only while Tonbab owns stock.
	 */
	import { resolve } from '$app/paths';
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { Ban, PackageCheck, Pencil, Send, Trash2 } from '@lucide/svelte';
	import { Badge, Banner, Button, Card, DescriptionList, FormField, ResourceLayout, TextInput, Textarea } from '$lib/components/admin/kit';
	import { Page, confirmAction, toast, type MenuAction } from '$lib/components/admin';
	import Modal from '$lib/components/admin/Modal.svelte';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDate, formatDateTime, formatNumber } from '$lib/i18n/format';
	import { locationLabel } from '../../inventory/labels';
	import { stockOpsError, transferStatus } from '../labels';
	import TransferForm from '../TransferForm.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const t = $derived(data.transfer);
	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const readOnly = $derived(Boolean(data.stockOwner));
	const status = $derived(transferStatus(t.status));
	const isDraft = $derived(t.status === 'draft');
	const from = $derived(locationLabel({ id: t.fromLocationId, name: t.fromLocationName }));
	const to = $derived(locationLabel({ id: t.toLocationId, name: t.toLocationName }));
	let busy = $state(false);
	let saving = $state(false);
	let stepError = $state<string | null>(null);

	async function post(action: string, body: FormData) {
		const res = await fetch(action, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
		return deserialize(await res.text());
	}

	function failure(result: Awaited<ReturnType<typeof post>>): string {
		const d = result.type === 'failure' ? (result.data as { error?: string; lines?: string[] }) : null;
		const msg = stockOpsError(d?.error, data.stockOwner);
		return d?.error === 'short' && d.lines?.length ? `${msg} ${m.tr_short_lines({ lines: d.lines.join(', ') })}` : msg;
	}

	async function step(to: 'in_transit' | 'received' | 'cancelled', done: string): Promise<void> {
		if (busy) return;
		busy = true;
		stepError = null;
		try {
			const body = new FormData();
			body.set('to', to);
			const result = await post('?/transition', body);
			if (result.type !== 'success') {
				stepError = failure(result);
				toast.error(stepError);
				await invalidateAll();
				return;
			}
			toast.success(done);
			await invalidateAll();
		} catch {
			toast.error(m.admin_toast_error());
		} finally {
			busy = false;
		}
	}

	/** A draft's form may have unsaved edits: save, then ship. */
	async function ship() {
		const form = document.getElementById('transfer-form') as HTMLFormElement | null;
		if (form) {
			busy = true;
			try {
				const saved = await post('?/save', new FormData(form));
				if (saved.type !== 'success') {
					stepError = failure(saved);
					toast.error(stepError);
					return;
				}
			} finally {
				busy = false;
			}
			await invalidateAll();
		}
		const ok = await confirmAction({
			title: m.tr_ship_title({ number: t.number }),
			body: m.tr_ship_body({ count: n(t.units), from }),
			confirmLabel: m.tr_ship()
		});
		if (ok) await step('in_transit', m.tr_shipped_done());
	}

	async function receive() {
		const ok = await confirmAction({
			title: m.tr_receive_title({ number: t.number }),
			body: m.tr_receive_body({ count: n(t.units), to }),
			confirmLabel: m.tr_receive()
		});
		if (ok) await step('received', m.tr_received_done());
	}

	async function cancel() {
		const ok = await confirmAction({
			title: m.tr_cancel_title({ number: t.number }),
			body: t.status === 'in_transit' ? m.tr_cancel_body_transit({ from }) : m.tr_cancel_body_draft(),
			confirmLabel: m.tr_cancel(),
			tone: 'critical'
		});
		if (ok) await step('cancelled', m.tr_cancelled_done());
	}

	async function removeDraft() {
		const ok = await confirmAction({
			title: m.tr_delete_title({ number: t.number }),
			body: m.tr_delete_body(),
			confirmLabel: m.po_delete(),
			tone: 'critical'
		});
		if (!ok) return;
		busy = true;
		try {
			const result = await post('?/remove', new FormData());
			if (result.type === 'redirect') {
				toast.success(m.tr_deleted());
				window.location.assign(result.location);
				return;
			}
			toast.error(failure(result));
		} finally {
			busy = false;
		}
	}

	// ── Reference and notes in transit ───────────────────────────
	let detailsOpen = $state(false);
	let reference = $state('');
	let notes = $state('');
	function openDetails() {
		reference = t.reference ?? '';
		notes = t.notes ?? '';
		detailsOpen = true;
	}
	async function submitDetails(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		busy = true;
		try {
			const body = new FormData();
			body.set('reference', reference);
			body.set('notes', notes);
			const result = await post('?/details', body);
			if (result.type !== 'success') {
				toast.error(failure(result));
				return;
			}
			detailsOpen = false;
			toast.success(m.tr_saved());
			await invalidateAll();
		} finally {
			busy = false;
		}
	}

	const primary = $derived.by(() => {
		if (readOnly) return undefined;
		if (isDraft) return { label: m.tr_ship(), icon: Send, onSelect: ship, loading: busy || saving, loadingLabel: m.po_saving() };
		if (t.status === 'in_transit') return { label: m.tr_receive(), icon: PackageCheck, onSelect: receive, loading: busy, loadingLabel: m.po_saving() };
		return undefined;
	});

	const secondary = $derived.by<MenuAction[]>(() =>
		!readOnly && isDraft
			? [{ label: m.po_save_draft(), onSelect: () => (document.getElementById('transfer-form') as HTMLFormElement | null)?.requestSubmit() }]
			: []
	);

	const more = $derived.by<MenuAction[]>(() => {
		if (readOnly) return [];
		const items: MenuAction[] = [];
		if (t.status === 'in_transit') items.push({ label: m.po_edit_details(), icon: Pencil, onSelect: openDetails });
		if (data.transitions.includes('cancelled')) items.push({ label: m.tr_cancel(), icon: Ban, tone: 'critical', onSelect: cancel });
		if (isDraft) items.push({ label: m.po_delete(), icon: Trash2, tone: 'critical', onSelect: removeDraft });
		return items;
	});

	const EVENT_LABEL: Record<string, (p: { count: string }) => string> = {
		shipped: m.tr_event_shipped,
		received: m.tr_event_received,
		cancelled: m.tr_event_cancelled
	};
</script>

{#snippet meta()}
	<Badge status={t.status} label={status.label} tone={status.tone} progress={status.progress} />
{/snippet}

<svelte:head>
	<title>{t.number} — {adminBrand()}</title>
</svelte:head>

<Page
	title={t.number}
	titleMeta={meta}
	width="default"
	backHref={resolve('/(admin)/admin/shop/transfers')}
	backLabel={m.tr_title()}
	primaryAction={primary}
	secondaryActions={secondary}
	moreActions={more}
>
	{#if data.stockOwner}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.tr_managed_banner({ app: data.stockOwner })}</Banner>
		</div>
	{/if}
	{#if stepError}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="critical">{stepError}</Banner>
		</div>
	{/if}

	{#if isDraft && !readOnly && data.form}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.tr_draft_banner()}</Banner>
		</div>
		<TransferForm
			locations={data.form.locations}
			variants={data.form.variants}
			available={data.form.available}
			stockOwner={data.stockOwner}
			initial={{
				fromLocationId: t.fromLocationId,
				toLocationId: t.toLocationId,
				reference: t.reference ?? '',
				notes: t.notes ?? '',
				lines: t.lines.map((l) => ({ variantId: l.variantId, qty: l.qty, title: l.title, sku: l.sku }))
			}}
			onSaving={(s) => (saving = s)}
		/>
	{:else}
		{#if t.status === 'in_transit'}
			<div class="mb-[var(--admin-space-section)]">
				<Banner tone="info">{m.tr_in_transit_banner({ to })}</Banner>
			</div>
		{/if}
		<ResourceLayout>
			{#snippet main()}
				<Card title={m.tr_lines_title()} flush>
					<ul class="divide-y divide-border">
						{#each t.lines as l (l.id)}
							<li class="flex items-start justify-between gap-3 px-[var(--admin-space-card)] py-3">
								<span class="min-w-0">
									{#if l.productId}
										<a class="type-body block truncate font-medium underline-offset-2 hover:underline" href={resolve('/(admin)/admin/shop/products/[id]', { id: l.productId })}>{l.title}</a>
									{:else}
										<span class="type-body block truncate font-medium">{l.title}</span>
									{/if}
									<span class="type-caption block text-muted-foreground">{l.sku ?? '—'}</span>
								</span>
								<span class="shrink-0 text-right">
									<span class="type-body block tabular-nums">{n(l.qty)}</span>
									{#if t.status === 'received'}
										<span class="type-caption block text-muted-foreground">{m.tr_line_received({ count: n(l.qtyReceived) })}</span>
									{:else if t.status === 'in_transit'}
										<span class="type-caption block text-muted-foreground">{m.tr_line_shipped({ count: n(l.qtyShipped) })}</span>
									{/if}
								</span>
							</li>
						{/each}
					</ul>
					{#snippet footer()}
						<div class="flex justify-end type-body">
							<span class="font-semibold">{m.po_total_units({ count: n(t.units) })}</span>
						</div>
					{/snippet}
				</Card>
				<Card title={m.tr_history_title()}>
					{#if t.events.length === 0}
						<p class="type-body text-muted-foreground">{m.tr_history_empty()}</p>
					{:else}
						<ol class="divide-y divide-border">
							{#each t.events as e (e.id)}
								<li class="py-2.5">
									<span class="type-body block">{(EVENT_LABEL[e.kind] ?? m.tr_event_cancelled)({ count: n(e.units) })}</span>
									<span class="type-caption block text-muted-foreground">
										{[formatDateTime(e.createdAt, locale), e.actorName ? m.inv_history_by({ name: e.actorName }) : null].filter(Boolean).join(' · ')}
									</span>
									{#if e.note}<span class="type-caption block break-words text-muted-foreground">{e.note}</span>{/if}
								</li>
							{/each}
						</ol>
					{/if}
				</Card>
			{/snippet}
			{#snippet aside()}
				<Card title={m.po_details_title()}>
					<DescriptionList
						items={[
							{ term: m.tr_from(), value: from },
							{ term: m.tr_to(), value: to },
							{ term: m.tr_reference(), value: t.reference },
							...(t.shippedAt ? [{ term: m.tr_shipped_at(), value: formatDate(t.shippedAt, locale) }] : []),
							...(t.receivedAt ? [{ term: m.po_received_at(), value: formatDate(t.receivedAt, locale) }] : []),
							...(t.cancelledAt ? [{ term: m.po_cancelled_at(), value: formatDate(t.cancelledAt, locale) }] : [])
						]}
					/>
					{#if t.notes}
						<p class="type-body mt-3 whitespace-pre-line break-words">{t.notes}</p>
					{/if}
				</Card>
			{/snippet}
		</ResourceLayout>
	{/if}
</Page>

<Modal bind:open={detailsOpen} title={m.po_edit_details()}>
	<form id="transfer-details" class="space-y-4" onsubmit={submitDetails} novalidate>
		<FormField label={m.tr_reference()} help={m.tr_reference_help()} optional>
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
		<Button type="submit" form="transfer-details" disabled={busy}>{m.po_save()}</Button>
	{/snippet}
</Modal>
