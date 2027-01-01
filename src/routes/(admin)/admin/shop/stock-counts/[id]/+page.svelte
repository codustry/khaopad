<script lang="ts">
	/**
	 * One stock count (#368, part 5). Counting works on a phone: search,
	 * "To count" shows what is left, each line takes a number (or "Same"
	 * when the shelf matches). Only changed lines are saved, so two people
	 * can count different shelves of the same count. Review lists the
	 * differences against on hand now; apply sets stock to the counts.
	 */
	import { resolve } from '$app/paths';
	import { deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { Ban, Check, ClipboardCheck, Trash2 } from '@lucide/svelte';
	import { Badge, Banner, Button, Card, DescriptionList, FormField, ResourceLayout, SaveBar, TextInput, Textarea } from '$lib/components/admin/kit';
	import { Page, confirmAction, toast, type MenuAction } from '$lib/components/admin';
	import Modal from '$lib/components/admin/Modal.svelte';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDate, formatDateTime, formatNumber } from '$lib/i18n/format';
	import { locationLabel } from '../../inventory/labels';
	import { countStatus, stockOpsError } from '../../transfers/labels';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	type Line = PageData['count']['lines'][number];
	const c = $derived(data.count);
	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const signed = (v: number) => (v > 0 ? `+${n(v)}` : n(v === 0 ? 0 : v));
	const readOnly = $derived(Boolean(data.stockOwner));
	const counting = $derived(c.status === 'draft' && !readOnly);
	const status = $derived(countStatus(c.status));
	const where = $derived(locationLabel({ id: c.locationId, name: c.locationName }));

	// What the person typed, per line id. Saved values come from the server.
	let typed = $state<Record<string, string>>({});
	const saved = (l: Line) => (l.counted === null ? '' : String(l.counted));
	const valueOf = (l: Line) => typed[l.id] ?? saved(l);
	const parsed = (v: string): number | null | undefined => {
		const t = v.trim();
		if (t === '') return null;
		const num = Number(t);
		return Number.isInteger(num) && num >= 0 ? num : undefined;
	};
	const changed = $derived(c.lines.filter((l) => typed[l.id] !== undefined && typed[l.id].trim() !== saved(l)));
	const invalid = $derived(changed.filter((l) => parsed(typed[l.id]) === undefined));
	const countedNow = (l: Line) => parsed(valueOf(l));
	const diffOf = (l: Line) => {
		const v = countedNow(l);
		return v === null || v === undefined ? null : v - l.onHand;
	};

	const stats = $derived.by(() => {
		let counted = 0;
		let differ = 0;
		let up = 0;
		let down = 0;
		for (const l of c.lines) {
			const d = diffOf(l);
			if (d === null) continue;
			counted += 1;
			if (d !== 0) differ += 1;
			if (d > 0) up += d;
			if (d < 0) down -= d;
		}
		return { counted, differ, up, down };
	});

	/** Once applied, what moved; before, what would move now. */
	const summary = $derived.by(() => {
		if (c.status !== 'applied') return stats;
		const moved = c.lines.map((l) => l.appliedDelta ?? 0);
		return {
			counted: c.countedCount,
			differ: moved.filter((d) => d !== 0).length,
			up: moved.reduce((a, d) => a + Math.max(d, 0), 0),
			down: -moved.reduce((a, d) => a + Math.min(d, 0), 0)
		};
	});

	// ── Filter ────────────────────────────────────────────────────
	let q = $state('');
	let show = $state<'todo' | 'all' | 'diff'>('all');
	const visible = $derived.by(() => {
		const needle = q.trim().toLowerCase();
		return c.lines.filter((l) => {
			if (needle && !`${l.title} ${l.sku ?? ''}`.toLowerCase().includes(needle)) return false;
			if (show === 'todo') return countedNow(l) === null;
			if (show === 'diff') {
				if (c.status === 'applied') return (l.appliedDelta ?? 0) !== 0;
				const d = diffOf(l);
				return d !== null && d !== 0;
			}
			return true;
		});
	});
	const SHOW_LIMIT = 300;

	// ── Save / apply ──────────────────────────────────────────────
	let busy = $state(false);

	async function post(action: string, body: FormData) {
		const res = await fetch(action, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
		return deserialize(await res.text());
	}

	async function save(): Promise<boolean> {
		if (invalid.length) {
			toast.error(m.sc_err_bad_number());
			return false;
		}
		if (changed.length === 0) return true;
		busy = true;
		try {
			const body = new FormData();
			body.set('entries', JSON.stringify(changed.map((l) => ({ lineId: l.id, counted: parsed(typed[l.id]) ?? null }))));
			const result = await post('?/save', body);
			if (result.type !== 'success') {
				toast.error(stockOpsError(result.type === 'failure' ? result.data?.error : null, data.stockOwner));
				return false;
			}
			toast.success(m.sc_saved({ count: n(changed.length) }));
			await invalidateAll();
			typed = {};
			return true;
		} catch {
			toast.error(m.admin_toast_error());
			return false;
		} finally {
			busy = false;
		}
	}

	let reviewOpen = $state(false);
	let applyNote = $state('');
	let applyError = $state<string | null>(null);
	async function openReview() {
		if (!(await save())) return;
		applyNote = '';
		applyError = null;
		reviewOpen = true;
	}
	const differences = $derived(c.lines.filter((l) => l.counted !== null && l.counted !== l.onHand));

	async function submitApply(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		busy = true;
		applyError = null;
		try {
			const body = new FormData();
			body.set('note', applyNote);
			const result = await post('?/apply', body);
			if (result.type !== 'success') {
				applyError = stockOpsError(result.type === 'failure' ? result.data?.error : null, data.stockOwner);
				return;
			}
			reviewOpen = false;
			const d = result.data as { changed: number };
			toast.success(m.sc_applied_done({ count: n(d.changed) }));
			await invalidateAll();
		} catch {
			applyError = m.admin_toast_error();
		} finally {
			busy = false;
		}
	}

	async function cancelCount() {
		const ok = await confirmAction({
			title: m.sc_cancel_title({ number: c.number }),
			body: m.sc_cancel_body(),
			confirmLabel: m.sc_cancel(),
			tone: 'critical'
		});
		if (!ok) return;
		const result = await post('?/cancel', new FormData());
		if (result.type !== 'success') {
			toast.error(stockOpsError(result.type === 'failure' ? result.data?.error : null, data.stockOwner));
			return;
		}
		toast.success(m.sc_cancelled_done());
		typed = {};
		await invalidateAll();
	}

	async function removeCount() {
		const ok = await confirmAction({
			title: m.sc_delete_title({ number: c.number }),
			body: m.sc_delete_body(),
			confirmLabel: m.po_delete(),
			tone: 'critical'
		});
		if (!ok) return;
		const result = await post('?/remove', new FormData());
		if (result.type === 'redirect') {
			window.location.assign(result.location);
			return;
		}
		toast.error(stockOpsError(result.type === 'failure' ? result.data?.error : null, data.stockOwner));
	}

	const primary = $derived(
		counting
			? { label: m.sc_review(), icon: ClipboardCheck, onSelect: openReview, loading: busy, loadingLabel: m.po_saving() }
			: undefined
	);
	const more = $derived.by<MenuAction[]>(() => {
		if (readOnly) return [];
		if (c.status === 'draft') return [{ label: m.sc_cancel(), icon: Ban, tone: 'critical', onSelect: cancelCount }];
		if (c.status === 'cancelled') return [{ label: m.po_delete(), icon: Trash2, tone: 'critical', onSelect: removeCount }];
		return [];
	});

	function scopeText(): string {
		if (c.scope.kind === 'vendor') return m.sc_scope_vendor_of({ vendor: c.scope.vendor });
		if (c.scope.kind === 'variants') return m.sc_scope_picked_of({ count: n(c.scope.variantIds.length) });
		return m.sc_scope_all();
	}

	const diffTone = (d: number) =>
		d > 0 ? 'text-[color:var(--admin-success-text)]' : d < 0 ? 'text-[color:var(--admin-critical-text)]' : 'text-muted-foreground';
</script>

{#snippet meta()}
	<Badge status={c.status} label={status.label} tone={status.tone} progress={status.progress} />
{/snippet}

<svelte:head>
	<title>{c.number} — {adminBrand()}</title>
</svelte:head>

<Page
	title={c.number}
	titleMeta={meta}
	description={`${where} · ${scopeText()}`}
	width="default"
	backHref={resolve('/(admin)/admin/shop/stock-counts')}
	backLabel={m.sc_title()}
	primaryAction={primary}
	moreActions={more}
>
	{#if data.stockOwner}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.tr_managed_banner({ app: data.stockOwner })}</Banner>
		</div>
	{:else if counting}
		<div class="mb-[var(--admin-space-section)]">
			<Banner tone="info">{m.sc_counting_banner()}</Banner>
		</div>
	{/if}

	<ResourceLayout>
		{#snippet main()}
			<Card flush>
				<div class="space-y-3 px-[var(--admin-space-card)] pt-[var(--admin-space-card)]">
					<div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
						{#each [[m.sc_stat_counted(), m.sc_counted_of({ counted: n(summary.counted), total: n(c.lineCount) })], [m.sc_stat_differ(), n(summary.differ)], [m.sc_stat_up(), signed(summary.up)], [m.sc_stat_down(), signed(-summary.down)]] as [label, value] (label)}
							<div class="rounded-md border border-border p-2.5">
								<span class="type-caption block text-muted-foreground">{label}</span>
								<span class="type-body block font-semibold tabular-nums">{value}</span>
							</div>
						{/each}
					</div>
					<TextInput type="search" placeholder={m.sc_search_lines()} aria-label={m.sc_search_lines()} bind:value={q} />
					<div class="flex flex-wrap gap-2" role="group" aria-label={m.sc_show()}>
						{#each (c.status === 'draft' ? [['all', m.sc_show_all()], ['todo', m.sc_show_todo()], ['diff', m.sc_show_diff()]] : [['all', m.sc_show_all()], ['diff', m.sc_show_diff()]]) as [value, label] (value)}
							<Button size="sm" variant={show === value ? 'default' : 'outline'} aria-pressed={show === value} onclick={() => (show = value as typeof show)}>{label}</Button>
						{/each}
					</div>
				</div>
				{#if visible.length === 0}
					<p class="type-body px-[var(--admin-space-card)] py-6 text-muted-foreground">{m.sc_no_lines()}</p>
				{:else}
					<ul class="mt-3 divide-y divide-border border-t border-border">
						{#each visible.slice(0, SHOW_LIMIT) as l (l.id)}
							{@const d = c.status === 'applied' ? l.appliedDelta : diffOf(l)}
							<li class="flex items-center gap-3 px-[var(--admin-space-card)] py-2.5">
								<span class="min-w-0 flex-1">
									<span class="type-body block truncate font-medium">{l.title}</span>
									<span class="type-caption block truncate text-muted-foreground">
										{[l.sku, c.status === 'applied' && l.counted !== null ? m.sc_was({ count: n(l.expected) }) : m.sc_on_hand({ count: n(l.onHand) })].filter(Boolean).join(' · ')}
										{#if d !== null && d !== undefined}
											· <span class={diffTone(d)}>{d === 0 ? m.sc_matches() : signed(d)}</span>
										{/if}
									</span>
								</span>
								{#if counting}
									<Button
										variant="ghost"
										size="icon"
										aria-label={m.sc_same_for({ name: l.title })}
										title={m.sc_same()}
										onclick={() => (typed[l.id] = String(l.onHand))}
									>
										<Check aria-hidden="true" />
									</Button>
									<span class="w-20 shrink-0 sm:w-24">
										<TextInput
											inputmode="numeric"
											autocomplete="off"
											enterkeyhint="next"
											aria-label={m.sc_counted_for({ name: l.title })}
											aria-invalid={typed[l.id] !== undefined && parsed(typed[l.id]) === undefined}
											value={valueOf(l)}
											oninput={(e) => (typed[l.id] = (e.currentTarget as HTMLInputElement).value)}
										/>
									</span>
								{:else}
									<span class="shrink-0 text-right type-body tabular-nums">{l.counted === null ? '—' : n(l.counted)}</span>
								{/if}
							</li>
						{/each}
					</ul>
					{#if visible.length > SHOW_LIMIT}
						<p class="type-caption px-[var(--admin-space-card)] py-3 text-muted-foreground">{m.sc_more_lines({ count: n(visible.length - SHOW_LIMIT) })}</p>
					{/if}
				{/if}
			</Card>
		{/snippet}
		{#snippet aside()}
			<Card title={m.po_details_title()}>
				<DescriptionList
					items={[
						{ term: m.inv_location(), value: where },
						{ term: m.sc_scope(), value: scopeText() },
						{ term: m.sc_started(), value: formatDate(c.createdAt, locale) },
						...(c.appliedAt ? [{ term: m.sc_applied_at(), value: formatDate(c.appliedAt, locale) }] : []),
						...(c.cancelledAt ? [{ term: m.po_cancelled_at(), value: formatDate(c.cancelledAt, locale) }] : [])
					]}
				/>
				{#if c.notes}
					<p class="type-body mt-3 whitespace-pre-line break-words">{c.notes}</p>
				{/if}
			</Card>
			{#if c.events.length}
				<Card title={m.tr_history_title()}>
					<ol class="divide-y divide-border">
						{#each c.events as e (e.id)}
							<li class="py-2.5">
								<span class="type-body block">{e.kind === 'applied' ? m.sc_event_applied({ count: n(e.units) }) : m.sc_event_cancelled()}</span>
								<span class="type-caption block text-muted-foreground">
									{[formatDateTime(e.createdAt, locale), e.actorName ? m.inv_history_by({ name: e.actorName }) : null].filter(Boolean).join(' · ')}
								</span>
								{#if e.note}<span class="type-caption block break-words text-muted-foreground">{e.note}</span>{/if}
							</li>
						{/each}
					</ol>
				</Card>
			{/if}
		{/snippet}
	</ResourceLayout>

	{#if counting}
		<SaveBar
			dirty={changed.length > 0}
			saving={busy}
			onSave={save}
			onDiscard={() => (typed = {})}
			saveLabel={m.sc_save_counts()}
			message={m.sc_unsaved({ count: n(changed.length) })}
		/>
	{/if}
</Page>

<Modal bind:open={reviewOpen} title={m.sc_review_title({ number: c.number })} description={m.sc_review_help({ location: where })}>
	<form id="count-apply" class="space-y-4" onsubmit={submitApply} novalidate>
		{#if applyError}
			<Banner tone="critical">{applyError}</Banner>
		{/if}
		<p class="type-body">
			{m.sc_review_summary({ counted: n(c.countedCount), total: n(c.lineCount), changes: n(differences.length) })}
		</p>
		{#if differences.length}
			<ul class="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">
				{#each differences as l (l.id)}
					{@const d = (l.counted ?? 0) - l.onHand}
					<li class="flex items-center justify-between gap-3 px-3 py-2">
						<span class="min-w-0">
							<span class="type-body block truncate">{l.title}</span>
							<span class="type-caption block text-muted-foreground">{m.sc_from_to({ from: n(l.onHand), to: n(l.counted ?? 0) })}</span>
						</span>
						<span class="shrink-0 type-body font-semibold tabular-nums {diffTone(d)}">{signed(d)}</span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="type-body text-muted-foreground">{m.sc_no_differences()}</p>
		{/if}
		{#if c.countedCount < c.lineCount}
			<p class="type-help text-muted-foreground">{m.sc_uncounted_note({ count: n(c.lineCount - c.countedCount) })}</p>
		{/if}
		<FormField label={m.inv_note()} optional>
			{#snippet control(a)}
				<Textarea id={a.id} aria-describedby={a.describedBy} rows={2} maxlength={500} bind:value={applyNote} />
			{/snippet}
		</FormField>
	</form>
	{#snippet footer()}
		<Button variant="outline" onclick={() => (reviewOpen = false)}>{m.admin_cancel()}</Button>
		<Button type="submit" form="count-apply" disabled={busy || c.countedCount === 0}>{m.sc_apply({ count: n(differences.length) })}</Button>
	{/snippet}
</Modal>
