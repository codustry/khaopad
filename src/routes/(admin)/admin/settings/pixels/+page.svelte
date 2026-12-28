<script lang="ts">
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import {
		Badge,
		Banner,
		Card,
		EmptyState,
		FormField,
		Page,
		SaveBar,
		TextInput
	} from '$lib/components/admin/kit';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const rows = [
		{
			key: 'ga4',
			label: m.admin_pixels_ga4(),
			help: m.admin_pixels_ga4_help(),
			placeholder: 'G-XXXXXXXXXX',
			secret: 'GA4_API_SECRET',
		},
		{
			key: 'meta',
			label: m.admin_pixels_meta(),
			help: m.admin_pixels_meta_help(),
			placeholder: '123456789012345',
			secret: 'META_CAPI_TOKEN',
		},
		{
			key: 'tiktok',
			label: m.admin_pixels_tiktok(),
			help: m.admin_pixels_tiktok_help(),
			placeholder: 'CXXXXXXXXXXXXXXXXXXX',
			secret: 'TIKTOK_EVENTS_TOKEN',
		},
		{
			key: 'line',
			label: m.admin_pixels_line(),
			help: m.admin_pixels_line_help(),
			placeholder: '00000000-0000-0000-0000-000000000000',
			secret: null,
		},
	] as const;

	type Key = (typeof rows)[number]['key'];
	const fromData = (): Record<Key, string> => ({
		ga4: data.ids.ga4 ?? '',
		meta: data.ids.meta ?? '',
		tiktok: data.ids.tiktok ?? '',
		line: data.ids.line ?? ''
	});
	// One form, one SaveBar: the bar shows once an ID changed.
	let saved = $state(fromData());
	let values = $state(fromData());
	let saving = $state(false);
	const dirty = $derived(rows.some((r) => values[r.key] !== saved[r.key]));

	const statusLabel: Record<string, () => string> = {
		pending: m.admin_pixels_status_pending,
		sent: m.admin_pixels_status_sent,
		skipped: m.admin_pixels_status_skipped,
		failed: m.admin_pixels_status_failed,
	};
</script>

<svelte:head>
	<title>{m.admin_pixels_title()} — {adminBrand()}</title>
</svelte:head>

<Page width="narrow" title={m.admin_pixels_title()} description={m.admin_pixels_help()} backHref={resolve('/(admin)/admin/settings')} backLabel={m.cms_settings()}>
	<div class="space-y-[var(--admin-space-section)]">
		<form
			method="POST"
			use:enhance={() => {
				saving = true;
				return async ({ update, result }) => {
					await update({ reset: false });
					saving = false;
					if (result.type === 'success') saved = { ...values };
				};
			}}
		>
			<Card title={m.admin_pixels_ids()} description={m.admin_pixels_consent_note()}>
				{#if form?.saved}
					<Banner tone="success">{m.admin_pixels_saved()}</Banner>
				{/if}
				{#each rows as row (row.key)}
					<div class="space-y-2">
						<FormField
							label={row.label}
							help={row.help}
							error={form?.invalid === row.key ? m.admin_pixels_invalid() : null}
						>
							{#snippet control(a)}
								<TextInput
									id={a.id}
									aria-describedby={a.describedBy}
									aria-invalid={a.invalid}
									name={row.key}
									bind:value={values[row.key]}
									placeholder={row.placeholder}
									autocomplete="off"
									spellcheck={false}
								/>
							{/snippet}
						</FormField>
						{#if row.secret}
							<p class="type-help ink-subdued flex flex-wrap items-center gap-2">
								<span>{m.admin_pixels_server_side()}</span>
								<code class="font-mono">{row.secret}</code>
								{#if data.secrets[row.key]}
									<Badge status="set" tone="success" label={m.admin_pixels_secret_set()} />
								{:else}
									<Badge status="missing" tone="neutral" label={m.admin_pixels_secret_missing()} />
								{/if}
							</p>
						{:else}
							<p class="type-help ink-subdued">{m.admin_pixels_line_browser_only()}</p>
						{/if}
					</div>
				{/each}
			</Card>
			<SaveBar {dirty} {saving} saveLabel={m.admin_pixels_save()} onDiscard={() => (values = { ...saved })} />
		</form>

		<Card title={m.admin_pixels_recent()} description={m.admin_pixels_recent_help()}>
			{#if data.recent.length === 0}
				<EmptyState size="sm" title={m.admin_pixels_recent_empty()} />
			{:else}
				<ul class="divide-y divide-border">
					{#each data.recent as r (r.id)}
						<li class="type-body flex flex-wrap items-center justify-between gap-2 py-2">
							<span class="type-help font-mono">{r.eventId}</span>
							<span class="type-help flex flex-wrap items-center gap-2">
								{#each Object.entries(r.results) as [dest, res] (dest)}
									<span class={res.ok ? 'text-foreground' : 'text-destructive'}
										>{dest}{res.status ? ` ${res.status}` : ''}</span
									>
								{/each}
								<Badge
									status={r.status}
									tone={r.status === 'sent' ? 'success' : r.status === 'failed' ? 'critical' : 'neutral'}
									label={statusLabel[r.status]?.() ?? r.status}
								/>
							</span>
						</li>
					{/each}
				</ul>
			{/if}
		</Card>
	</div>
</Page>
