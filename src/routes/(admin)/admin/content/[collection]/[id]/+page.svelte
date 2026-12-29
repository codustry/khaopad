<script lang="ts">
	/**
	 * Registry-driven entry editor — Phase 4 (#68 §F).
	 *
	 * Every input here is generated from `collection_fields`. Nothing in
	 * this file knows what an "article" or a "product" is, which is the
	 * point: a content type added by inserting registry rows gets a
	 * working editor with no new code.
	 */
	import * as m from '$lib/paraglide/messages';
	import { Button } from '$lib/components/admin/kit';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { History } from '@lucide/svelte';
	import {
		Page,
		Card,
		FormField,
		TextInput,
		Select,
		Banner,
		SaveBar,
		Badge as StatusBadge
	} from '$lib/components/admin/kit';
	import { statusLabel } from '$lib/components/admin/status-map';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDateTime } from '$lib/i18n/format';
	import RegistryField from '$lib/components/admin/registry/RegistryField.svelte';
	import SpecPanel from '$lib/components/admin/specs/SpecPanel.svelte';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let submitting = $state(false);
	/** Any edit to the entry form shows the SaveBar (one save per form). */
	let dirty = $state(false);
	const ENTRY_FORM = 'registry-entry-form';
	// `defaultLocale` is a site-wide setting that never varies per navigation,
	// so seeding the tab selection once is intended. Per-record staleness is
	// handled by the {#key data.entry?.id} wrap around the form below.
	// svelte-ignore state_referenced_locally
	let activeLocale = $state(data.defaultLocale);

	const c = $derived(data.collection);
	const sharedFields = $derived(c.fields.filter((f) => !f.localized));
	const localizedFields = $derived(c.fields.filter((f) => f.localized));
	const justCreated = $derived(page.url.searchParams.get('created') === '1');

	function docValue(apiId: string): unknown {
		return data.values.document[apiId];
	}
	function locValue(locale: string, apiId: string): unknown {
		return data.values.localized[locale]?.[apiId];
	}

</script>

{#snippet headerActions()}
	{#if data.entry}
		<StatusBadge domain="content" status={data.entry.status} />
	{/if}
	{#if data.versionCount > 0}
		<span
			class="type-caption ink-subdued flex items-center gap-1"
			title={m.admin_reg_versions_title()}
		>
			<History class="h-3 w-3" />
			{m.admin_reg_versions({ count: data.versionCount })}
		</span>
	{/if}
{/snippet}

<svelte:head>
	<title>{data.isNew ? m.admin_reg_new_entry() : (data.entry?.slug ?? m.admin_reg_entry())} — {c.apiId} — {adminBrand()}</title>
</svelte:head>

<Page
	width="default"
	title={data.isNew ? m.admin_reg_new_entry() : (data.entry?.slug ?? m.admin_reg_entry())}
	breadcrumbs={[
		{
			label: c.apiId,
			href: resolve('/(admin)/admin/content/[collection]', {
				collection: c.apiId,
			}),
		},
		{ label: data.isNew ? m.admin_reg_new_entry() : (data.entry?.slug ?? m.admin_reg_entry()) },
	]}
	titleMeta={headerActions}
>

	<div class="space-y-[var(--admin-space-section)]">
	{#if justCreated}
		<Banner tone="success">{m.admin_reg_entry_created()}</Banner>
	{/if}
	{#if form?.error}
		<Banner tone="critical">{form.error}</Banner>
	{/if}
	{#if form?.success && form.message}
		<Banner tone="success">{form.message}</Banner>
	{/if}

	{#if c.fields.length === 0}
		<Card>
			<p class="type-body ink-subdued text-center">{m.admin_reg_type_no_fields()}</p>
		</Card>
	{:else}
		<!--
			Keyed per record: client-side navigation between two entries reuses
			this component, and children (e.g. MarkdownEditor's draft baseline)
			capture their seed values on mount. Remount them for each entry.
		-->
		{#key data.entry?.id ?? 'new'}
		<form
			id={ENTRY_FORM}
			method="POST"
			action="?/save"
			oninput={() => (dirty = true)}
			onchange={() => (dirty = true)}
			use:enhance={() => {
				submitting = true;
				return async ({ result, update }) => {
					await update({ reset: false });
					submitting = false;
					if (result.type === 'success' || result.type === 'redirect') dirty = false;
				};
			}}
			class="space-y-[var(--admin-space-section)]"
		>
			<!-- ── Entry-level fields ────────────────────────── -->
			<Card>
				<div class="grid gap-[var(--admin-space-stack)] sm:grid-cols-2">
					<FormField label={m.cms_slug()} help={m.admin_reg_slug_help()}>
						{#snippet control(a)}
							<TextInput
								id={a.id}
								aria-describedby={a.describedBy}
								name="slug"
								value={data.entry?.slug ?? ''}
								placeholder={c.kind === 'component'
									? m.admin_reg_slug_not_used()
									: m.admin_reg_slug_auto()}
								disabled={c.kind === 'component'}
								class="font-mono"
							/>
						{/snippet}
					</FormField>
					{#if c.draftPublish}
						<FormField label={m.admin_reg_status()}>
							{#snippet control(a)}
								<Select id={a.id} aria-describedby={a.describedBy} name="status">
									{#each ['draft', 'published', 'archived'] as s (s)}
										<option value={s} selected={(data.entry?.status ?? 'draft') === s}>
											{statusLabel('content', s)}
										</option>
									{/each}
								</Select>
							{/snippet}
						</FormField>
					{/if}
				</div>
			</Card>

			<!-- ── Shared (non-localized) fields ─────────────── -->
			{#if sharedFields.length > 0}
				<Card title={m.admin_content_col_fields()}>
					<div class="space-y-[var(--admin-space-stack)]">
						{#each sharedFields as field (field.id)}
							<RegistryField
								{field}
								value={data.values.relations[field.apiId] ??
									docValue(field.apiId)}
								uiLocale={data.defaultLocale}
								relationChoices={data.relationChoices[field.apiId] ?? []}
								relationTotal={data.relationTotals[field.apiId] ?? 0}
							/>
						{/each}
					</div>
				</Card>
			{/if}

			<!-- ── Localized fields, one tab per locale ──────── -->
			{#if localizedFields.length > 0}
				{#snippet localeSwitch()}
					<div class="flex gap-1">
						{#each data.supportedLocales as locale (locale)}
							<Button
								type="button"
								variant={activeLocale === locale ? 'default' : 'ghost'}
								size="sm"
								aria-pressed={activeLocale === locale}
								onclick={() => (activeLocale = locale)}
							>
								{locale.toUpperCase()}
							</Button>
						{/each}
					</div>
				{/snippet}
				<Card title={m.admin_reg_translations()} action={localeSwitch}>
					<!--
						Every locale's inputs stay MOUNTED, just visually hidden —
						they must all post, or switching tabs before save would
						silently drop the other locales' edits.
					-->
					{#each data.supportedLocales as locale (locale)}
						<div
							class="space-y-[var(--admin-space-stack)]"
							class:hidden={activeLocale !== locale}
							aria-hidden={activeLocale !== locale}
						>
							{#each localizedFields as field (field.id)}
								<RegistryField
									{field}
									{locale}
									value={locValue(locale, field.apiId)}
									uiLocale={data.defaultLocale}
								/>
							{/each}
						</div>
					{/each}

					{#if data.supportedLocales.length > 1}
						<p class="type-help ink-subdued mt-[var(--admin-space-stack)]">
							{m.admin_reg_translations_help_before()}
							<code>{data.defaultLocale}</code>
							{m.admin_reg_translations_help_after()}
						</p>
					{/if}
				</Card>
			{/if}

			{#if data.entry}
				<p class="type-help ink-subdued">
					{m.admin_reg_last_updated({ at: formatDateTime(data.entry.updatedAt, getLocale()) })}
				</p>
			{/if}

			<SaveBar
				{dirty}
				saving={submitting}
				alwaysVisible={data.isNew}
				saveLabel={data.isNew ? m.cms_create() : m.cms_save()}
			/>
		</form>
		{/key}
	{/if}

	<!-- ── Specifications (#130, #194) ── A sidecar to the entry
	     document, so it lives OUTSIDE the save form: each value posts its
	     own action and the entry form never has to round-trip. -->
	{#if data.spec}
		<SpecPanel
			spec={data.spec}
			supportedLocales={data.supportedLocales}
			specError={form && 'specError' in form ? (form.specError ?? null) : null}
			specSuccess={form && 'specSuccess' in form ? (form.specSuccess ?? null) : null}
		/>
	{/if}
	</div>
</Page>
