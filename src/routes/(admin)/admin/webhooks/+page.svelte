<script lang="ts">
	import { enhance } from '$app/forms';
	import { Plus } from '@lucide/svelte';
	import { Banner, Button, Card, EmptyState } from '$lib/components/admin/kit';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDateTime } from '$lib/i18n/format';
	import { resolve } from '$app/paths';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { confirmSubmit, Page, StatusBadge } from '$lib/components/admin';
	import type {
		WebhookDeliveryRecord,
		WebhookDeliveryStatus,
		WebhookEvent,
		WebhookRecord,
	} from '$lib/server/content/types';

	let {
		data,
		form,
	}: {
		data: {
			webhooks: WebhookRecord[];
			knownEvents: WebhookEvent[];
			deliveries: DeliveryRow[];
			problemsOnly: boolean;
		};
		form: { ok?: boolean; error?: string; webhookId?: string } | null;
	} = $props();

	type DeliveryRow = Pick<
		WebhookDeliveryRecord,
		| 'id'
		| 'webhookId'
		| 'event'
		| 'eventId'
		| 'status'
		| 'attempt'
		| 'responseStatus'
		| 'responseExcerpt'
		| 'nextAttemptAt'
		| 'createdAt'
		| 'updatedAt'
	>;

	const STATUS_LABEL: Record<WebhookDeliveryStatus, () => string> = {
		pending: m.cms_webhooks_status_pending,
		succeeded: m.cms_webhooks_status_succeeded,
		failed: m.cms_webhooks_status_failed,
		dead: m.cms_webhooks_status_dead,
	};

	const webhookLabel = $derived(new Map(data.webhooks.map((w) => [w.id, w.label])));

	let createOpen = $state(false);
	let editingId = $state<string | null>(null);

	// The shared admin formatter: Gregorian year, admin time zone.
	const fmt = (iso: string): string => formatDateTime(iso, getLocale());

	function startCreate() {
		createOpen = true;
		editingId = null;
	}
	function startEdit(id: string) {
		editingId = id;
		createOpen = false;
	}
</script>

<svelte:head>
	<title>{m.cms_webhooks()} — {adminBrand()}</title>
</svelte:head>

<Page
	width="wide"
	title={m.cms_webhooks()}
	description={m.cms_webhooks_help()}
	backHref={resolve('/(admin)/admin/settings')}
	backLabel={m.cms_settings()}
	primaryAction={{ label: m.cms_webhooks_new(), onSelect: startCreate }}
>

	<div class="space-y-[var(--admin-space-section)]">
		{#if form?.error}
			<Banner tone="critical">{form.error}</Banner>
		{/if}

		{#if form?.ok && form.webhookId}
			<Banner tone="success" title={m.cms_webhooks_created()}>
				<p class="type-help">{m.cms_webhooks_secret_hint()}</p>
			</Banner>
		{/if}

		{#if createOpen}
			<Card title={m.cms_webhooks_new()}>
			<form
				method="POST"
				action="?/create"
				use:enhance={() =>
					async ({ update, result }) => {
						await update();
						if (result.type === 'success') createOpen = false;
					}}
				class="space-y-[var(--admin-space-stack)]"
			>
				<div class="grid gap-3 sm:grid-cols-2">
					<label class="block">
						<span class="type-label">{m.cms_webhooks_label()}</span>
						<input
							name="label"
							required
							class="type-control mt-1 w-full rounded-md border border-input bg-background px-3 py-2"
						/>
					</label>
					<label class="block">
						<span class="type-label">{m.cms_webhooks_url()}</span>
						<input
							name="url"
							type="url"
							required
							placeholder="https://example.com/hook"
							class="type-control mt-1 w-full rounded-md border border-input bg-background px-3 py-2 font-mono"
						/>
					</label>
				</div>
				<fieldset class="block">
					<legend class="type-label mb-1">{m.cms_webhooks_events()}</legend>
					<div class="flex flex-wrap gap-2">
						{#each data.knownEvents as event (event)}
							<label
								class="type-help inline-flex items-center gap-1.5 rounded-md border border-input px-2 py-1"
							>
								<input type="checkbox" name="events" value={event} class="h-3.5 w-3.5" />
								<code>{event}</code>
							</label>
						{/each}
					</div>
				</fieldset>
				<Button type="submit">{m.cms_webhooks_create()}</Button>
			</form>
			</Card>
		{/if}

		{#if data.webhooks.length === 0}
			{#if !createOpen}
				<EmptyState title={m.cms_webhooks_empty()} description={m.cms_webhooks_empty_hint()}>
					{#snippet action()}
						<Button onclick={startCreate}><Plus aria-hidden="true" />{m.cms_webhooks_new()}</Button>
					{/snippet}
				</EmptyState>
			{/if}
		{:else}
			<div class="space-y-2">
				{#each data.webhooks as wh (wh.id)}
					<div class="rounded-md border border-border">
						<div class="flex items-center gap-3 rounded-t-md bg-muted/20 px-4 py-3">
							<StatusBadge
								status={wh.enabled ? 'active' : 'archived'}
								label={wh.enabled ? m.cms_webhooks_enabled() : m.cms_webhooks_disabled()}
							/>
							<div class="min-w-0 flex-1">
								<div class="type-label truncate">{wh.label}</div>
								<code class="type-help ink-subdued block truncate font-mono">
									{wh.url}
								</code>
							</div>
							<div class="flex items-center gap-2">
								<Button
									type="button"
									variant="outline"
									size="sm"
									onclick={() => (editingId === wh.id ? (editingId = null) : startEdit(wh.id))}
								>
									{editingId === wh.id ? m.cms_cancel() : m.cms_edit_article()}
								</Button>
								<form
									method="POST"
									action="?/delete"
									use:enhance={confirmSubmit({ title: m.admin_delete_named_confirm({ name: wh.url }), body: m.admin_delete_cannot_undo(), confirmLabel: m.cms_delete(), tone: 'critical' })}
								>
									<input type="hidden" name="id" value={wh.id} />
									<Button type="submit" variant="destructive" size="sm">
										{m.cms_delete()}
									</Button>
								</form>
							</div>
						</div>
						<div
							class="type-help ink-subdued flex flex-wrap items-center gap-2 bg-background px-4 py-2.5"
						>
							<span>{m.cms_webhooks_subscribed()}:</span>
							{#each wh.events as event (event)}
								<code class="rounded bg-muted px-1.5 py-0.5">{event}</code>
							{/each}
							<span class="ml-auto">{fmt(wh.createdAt)}</span>
						</div>
						{#if editingId === wh.id}
							<form
								method="POST"
								action="?/update"
								use:enhance={() =>
									async ({ update, result }) => {
										await update();
										if (result.type === 'success') editingId = null;
									}}
								class="space-y-3 border-t border-border p-4"
							>
								<input type="hidden" name="id" value={wh.id} />
								<div class="grid gap-3 sm:grid-cols-2">
									<label class="block">
										<span class="type-label">{m.cms_webhooks_label()}</span>
										<input
											name="label"
											value={wh.label}
											required
											class="type-control mt-1 w-full rounded-md border border-input bg-background px-3 py-2"
										/>
									</label>
									<label class="block">
										<span class="type-label">{m.cms_webhooks_url()}</span>
										<input
											name="url"
											type="url"
											value={wh.url}
											required
											class="type-control mt-1 w-full rounded-md border border-input bg-background px-3 py-2 font-mono"
										/>
									</label>
								</div>
								<fieldset>
									<legend class="type-label mb-1">{m.cms_webhooks_events()}</legend>
									<div class="flex flex-wrap gap-2">
										{#each data.knownEvents as event (event)}
											<label
												class="type-help inline-flex items-center gap-1.5 rounded-md border border-input px-2 py-1"
											>
												<input
													type="checkbox"
													name="events"
													value={event}
													checked={wh.events.includes(event)}
													class="h-3.5 w-3.5"
												/>
												<code>{event}</code>
											</label>
										{/each}
									</div>
								</fieldset>
								<label class="type-body inline-flex items-center gap-2">
									<input type="checkbox" name="enabled" checked={wh.enabled} class="h-4 w-4" />
									{m.cms_webhooks_enabled_label()}
								</label>
								<div class="flex gap-2">
									<Button type="submit">{m.cms_save()}</Button>
								</div>
							</form>
							<form
								method="POST"
								action="?/rotate"
								use:enhance={confirmSubmit({ title: m.cms_webhooks_rotate_confirm(), tone: 'critical' })}
								class="px-4 pb-4"
							>
								<input type="hidden" name="id" value={wh.id} />
								<Button type="submit" variant="outline" size="sm">
									{m.cms_webhooks_rotate()}
								</Button>
							</form>
							<details class="type-help ink-subdued px-4 pb-4">
								<summary class="cursor-pointer">{m.cms_webhooks_show_secret()}</summary>
								<code class="mt-2 block break-all rounded bg-muted px-3 py-2">
									{wh.secret}
								</code>
							</details>
						{/if}
					</div>
				{/each}
			</div>
		{/if}

		<Card title={m.cms_webhooks_deliveries()} description={m.cms_webhooks_deliveries_help()} flush>
			<div class="px-[var(--admin-space-card)] pb-[var(--admin-space-card)]">
				<!-- Segmented filter: 44px tap targets on phones. -->
				<nav
					aria-label={m.cms_webhooks_deliveries()}
					class="inline-flex overflow-hidden rounded-[var(--admin-radius-control)] border border-input"
				>
					<a
						href={resolve('/(admin)/admin/webhooks')}
						class={[
							'type-body inline-flex min-h-11 items-center px-3 md:min-h-8',
							!data.problemsOnly ? 'bg-foreground text-background type-medium' : 'bg-card hover:bg-muted'
						]}
						aria-current={!data.problemsOnly ? 'page' : undefined}
					>
						{m.cms_webhooks_deliveries_all()}
					</a>
					<a
						href={resolve('/(admin)/admin/webhooks?deliveries=problems')}
						class={[
							'type-body inline-flex min-h-11 items-center border-l border-input px-3 md:min-h-8',
							data.problemsOnly ? 'bg-foreground text-background type-medium' : 'bg-card hover:bg-muted'
						]}
						aria-current={data.problemsOnly ? 'page' : undefined}
					>
						{m.cms_webhooks_deliveries_problems()}
					</a>
				</nav>
			</div>
			{#if data.deliveries.length === 0}
				<div class="px-[var(--admin-space-card)] pb-[var(--admin-space-card)]">
					<EmptyState
						size="sm"
						title={data.problemsOnly ? m.cms_webhooks_deliveries_problems_empty() : m.cms_webhooks_deliveries_empty()}
						description={data.problemsOnly ? undefined : m.cms_webhooks_deliveries_empty_hint()}
					/>
				</div>
			{:else}
				<div class="overflow-x-auto border-t border-border">
					<table class="type-help w-full text-left">
						<thead class="bg-muted/20 text-muted-foreground">
							<tr>
								<th class="px-3 py-2 font-medium">{m.cms_webhooks_col_time()}</th>
								<th class="px-3 py-2 font-medium">{m.cms_webhooks_col_webhook()}</th>
								<th class="px-3 py-2 font-medium">{m.cms_webhooks_col_event()}</th>
								<th class="px-3 py-2 font-medium">{m.cms_webhooks_col_status()}</th>
								<th class="px-3 py-2 font-medium">{m.cms_webhooks_col_attempts()}</th>
								<th class="px-3 py-2 font-medium">{m.cms_webhooks_col_response()}</th>
								<th class="px-3 py-2"></th>
							</tr>
						</thead>
						<tbody>
							{#each data.deliveries as d (d.id)}
								<tr class="border-t border-border align-top">
									<td class="whitespace-nowrap px-3 py-2">{fmt(d.createdAt)}</td>
									<td class="px-3 py-2">{webhookLabel.get(d.webhookId) ?? d.webhookId}</td>
									<td class="px-3 py-2">
										<code>{d.event}</code>
										<code class="ink-subdued block" title="X-Khaopad-Event-Id">
											{d.eventId}
										</code>
									</td>
									<td class="px-3 py-2">
										<StatusBadge
											status={d.status}
											tone={d.status === 'dead' ? 'danger' : undefined}
											label={STATUS_LABEL[d.status]()}
										/>
										{#if d.status === 'pending' && d.nextAttemptAt}
											<span class="mt-1 block text-muted-foreground">
												{m.cms_webhooks_next_attempt({ time: fmt(d.nextAttemptAt) })}
											</span>
										{/if}
									</td>
									<td class="px-3 py-2">{d.attempt}</td>
									<td class="max-w-xs px-3 py-2">
										{#if d.responseStatus !== null}<code>{d.responseStatus}</code>{/if}
										{#if d.responseExcerpt}
											<span class="block truncate text-muted-foreground" title={d.responseExcerpt}>
												{d.responseExcerpt}
											</span>
										{/if}
									</td>
									<td class="px-3 py-2 text-right">
										{#if d.status !== 'pending'}
											<form method="POST" action="?/redeliver" use:enhance>
												<input type="hidden" name="id" value={d.id} />
												<Button type="submit" variant="outline" size="sm">
													{d.status === 'succeeded'
														? m.cms_webhooks_redeliver()
														: m.cms_webhooks_retry_now()}
												</Button>
											</form>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</Card>
	</div>
</Page>
