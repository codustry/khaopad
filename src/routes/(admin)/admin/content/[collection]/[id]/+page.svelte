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
	import { History, Trash2 } from '@lucide/svelte';
	import {
		Page,
		Card,
		FormField,
		TextInput,
		Select,
		CheckboxRow,
		Banner,
		SaveBar,
		Badge as StatusBadge
	} from '$lib/components/admin/kit';
	import { statusLabel } from '$lib/components/admin/status-map';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDateTime } from '$lib/i18n/format';
	import RegistryField from '$lib/components/admin/registry/RegistryField.svelte';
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

	// ── Specifications (#130) ─────────────────────────────────
	let specAttrKey = $state('');
	let specSubmitting = $state(false);
	const specAttr = $derived(data.specAttributes.find((a) => a.key === specAttrKey));

	type SpecValue = (typeof data.specValues)[number];
	// Grouped by attribute for display; rows arrive in definition order.
	// A plain object, not a Map: the whole structure is rebuilt on every
	// derived evaluation, so reactive collection types buy nothing here —
	// and the lint rule can't tell a rebuilt-per-run Map from a mutated one.
	const specGroups = $derived.by(() => {
		const groups: Record<string, SpecValue[]> = {};
		for (const v of data.specValues) {
			(groups[v.attributeKey] ??= []).push(v);
		}
		return Object.entries(groups);
	});

	function formatSpecValue(v: SpecValue): string {
		if (v.dataType === 'boolean') return v.displayValue === true ? m.admin_reg_yes() : m.admin_reg_no();
		if (Array.isArray(v.displayValue)) return v.displayValue.join(', ');
		const base = v.displayValue === null ? '—' : String(v.displayValue);
		// A non-null max means the value is a genuine range.
		const range = v.displayValueMax === null ? base : `${base}–${v.displayValueMax}`;
		return v.unit ? `${range} ${v.unit}` : range;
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

	<!-- ── Specifications (#130) ─────────────────────────────
	     Typed attribute values on this entry. A sidecar to the entry
	     document, so it lives OUTSIDE the save form: each value posts
	     its own action and the entry form never has to round-trip. -->
	{#if !data.isNew && data.entry}
		<Card title={m.admin_reg_specifications()}>
			<div class="space-y-[var(--admin-space-stack)]">
			{#if form && 'specError' in form && form.specError}
				<Banner tone="critical">{form.specError}</Banner>
			{/if}
			{#if form && 'specSuccess' in form && form.specSuccess}
				<Banner tone="success">{form.specSuccess}</Banner>
			{/if}

			{#if data.specAttributes.length === 0}
				<p class="type-body ink-subdued">
					{m.admin_reg_no_attributes_before()}
					<a href={resolve('/(admin)/admin/specs')} class="underline underline-offset-2">{m.admin_reg_specs_link()}</a>
					{m.admin_reg_no_attributes_after()}
				</p>
			{:else}
				{#if specGroups.length === 0}
					<p class="type-body ink-subdued">{m.admin_reg_no_values()}</p>
				{:else}
					<ul class="divide-y divide-border">
						{#each specGroups as [attributeKey, values] (attributeKey)}
							<li class="space-y-1 py-2">
								<p class="type-label">{attributeKey}</p>
								{#each values as v (`${v.attributeKey}|${v.qualifier ?? ''}|${v.locale ?? ''}`)}
									<div class="type-body flex items-center gap-2">
										<span class="flex-1">
											{formatSpecValue(v)}
										</span>
										{#if v.qualifier}
											<span
												class="type-caption ink-subdued rounded border border-border bg-muted px-1.5 py-0.5"
												title={m.admin_reg_qualifier()}
											>
												{v.qualifier}
											</span>
										{/if}
										{#if v.locale}
											<span
												class="type-caption ink-subdued rounded border border-border bg-muted px-1.5 py-0.5"
												title={m.admin_reg_locale()}
											>
												{v.locale}
											</span>
										{/if}
										<form
											method="POST"
											action="?/removeSpecValue"
											use:enhance={() => {
												specSubmitting = true;
												return async ({ update }) => {
													await update();
													specSubmitting = false;
												};
											}}
										>
											<input type="hidden" name="attributeKey" value={v.attributeKey} />
											<input type="hidden" name="qualifier" value={v.qualifier ?? ''} />
											<input type="hidden" name="locale" value={v.locale ?? ''} />
											<Button
												type="submit"
												variant="ghost"
												size="icon-sm"
												disabled={specSubmitting}
												aria-label={m.admin_reg_remove_value({ name: v.attributeKey })}
											>
												<Trash2 class="h-3.5 w-3.5" />
											</Button>
										</form>
									</div>
								{/each}
							</li>
						{/each}
					</ul>
				{/if}

				<!-- Add / update a value. `reset: false` is deliberate NOT
				     used here: after a save the row list refreshes and the
				     inputs should clear for the next value. -->
				<form
					method="POST"
					action="?/setSpecValue"
					use:enhance={() => {
						specSubmitting = true;
						return async ({ update }) => {
							await update();
							specSubmitting = false;
						};
					}}
					class="space-y-[var(--admin-space-stack)] border-t border-border pt-[var(--admin-space-stack)]"
				>
					<!-- A datalist keeps the picker searchable without a
					     dependency; the value is the machine key. -->
					<FormField label={m.admin_reg_attribute()}>
						{#snippet control(a)}
							<TextInput
								id={a.id}
								aria-describedby={a.describedBy}
								name="attributeKey"
								list="spec-attribute-options"
								bind:value={specAttrKey}
								placeholder={m.admin_reg_attribute_search()}
								autocomplete="off"
							/>
						{/snippet}
					</FormField>
					<datalist id="spec-attribute-options">
						{#each data.specAttributes as a (a.key)}
							<option value={a.key}>{a.dataType}</option>
						{/each}
					</datalist>

					{#if specAttr}
						<div class="flex flex-wrap items-end gap-3">
							{#if specAttr.dataType === 'number' || specAttr.dataType === 'measurement'}
								<FormField label={m.admin_reg_value()} required>
									{#snippet control(a)}
										<TextInput id={a.id} name="value" type="number" step="any" required width="short" />
									{/snippet}
								</FormField>
								<FormField label={m.admin_reg_max()} optional>
									{#snippet control(a)}
										<TextInput id={a.id} name="max" type="number" step="any" width="short" />
									{/snippet}
								</FormField>
								{#if specAttr.dataType === 'measurement' && specAttr.measureFamily}
									{@const units = data.unitsByFamily[specAttr.measureFamily] ?? []}
									{@const standardUnit = specAttr.standardUnit}
									<FormField label={m.admin_reg_unit()} required>
										{#snippet control(a)}
											<Select id={a.id} name="unit" required width="short">
												{#each units as unit (unit)}
													<option value={unit} selected={unit === standardUnit}>
														{unit}
													</option>
												{/each}
											</Select>
										{/snippet}
									</FormField>
								{/if}
							{:else if specAttr.dataType === 'select'}
								<FormField label={m.admin_reg_option()} required>
									{#snippet control(a)}
										<Select id={a.id} name="option" required width="medium">
											{#each specAttr.options as option (option)}
												<option value={option}>{option}</option>
											{/each}
										</Select>
									{/snippet}
								</FormField>
							{:else if specAttr.dataType === 'multiselect'}
								<fieldset class="w-full">
									<legend class="type-label">{m.admin_reg_options()}</legend>
									{#each specAttr.options as option (option)}
										<CheckboxRow name="options" value={option} label={option} />
									{/each}
								</fieldset>
							{:else if specAttr.dataType === 'boolean'}
								<input type="hidden" name="bool" value="false" />
								<CheckboxRow name="bool" value="true" label={m.admin_reg_yes()} />
							{:else if specAttr.dataType === 'text'}
								<FormField label={m.admin_field_type_text()} required class="min-w-48 flex-1">
									{#snippet control(a)}
										<TextInput id={a.id} name="text" required />
									{/snippet}
								</FormField>
								<FormField label={m.admin_reg_locale()}>
									{#snippet control(a)}
										<Select id={a.id} name="locale" width="short">
											<option value="">{m.admin_reg_none()}</option>
											{#each data.supportedLocales as locale (locale)}
												<option value={locale}>{locale}</option>
											{/each}
										</Select>
									{/snippet}
								</FormField>
							{/if}

							<FormField label={m.admin_reg_qualifier()} optional>
								{#snippet control(a)}
									<TextInput
										id={a.id}
										name="qualifier"
										placeholder={m.admin_reg_qualifier_placeholder()}
										list={specAttr.qualifiers.length > 0 ? 'spec-qualifier-options' : undefined}
										width="short"
									/>
								{/snippet}
							</FormField>
							{#if specAttr.qualifiers.length > 0}
								<datalist id="spec-qualifier-options">
									{#each specAttr.qualifiers as q (q)}
										<option value={q}></option>
									{/each}
								</datalist>
							{/if}

							<Button type="submit" variant="outline" disabled={specSubmitting}>
								{specSubmitting ? m.cms_saving() : m.admin_reg_add_value()}
							</Button>
						</div>
					{:else if specAttrKey.trim()}
						<p class="type-help ink-subdued">
							{m.admin_reg_no_attribute({ name: specAttrKey })}
						</p>
					{/if}
				</form>
			{/if}
			</div>
		</Card>
	{/if}
	</div>
</Page>
