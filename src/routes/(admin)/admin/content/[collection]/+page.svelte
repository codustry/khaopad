<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import {
		Page,
		Card,
		DataTable,
		IndexTable,
		FormField,
		TextInput,
		Select,
		CheckboxRow,
		Banner,
		Button,
		ActionMenu,
		EmptyState,
		SaveBar,
		Badge as StatusBadge
	} from '$lib/components/admin/kit';
	import Modal from '$lib/components/admin/Modal.svelte';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { Pencil, Plus, Star, Trash2 } from '@lucide/svelte';
	import { Badge } from '$lib/components/ui';
	import {
		confirmAction,
		type Column,
		type IndexView,
		type MenuAction
	} from '$lib/components/admin';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDate, formatDateTime } from '$lib/i18n/format';
	import {
		collectionKindLabel,
		fieldTypeLabel,
	} from '$lib/components/admin/field-type-labels';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let newType = $state('text');
	let submitting = $state(false);
	let addFieldOpen = $state(false);
	const ADD_FIELD_FORM = 'content-add-field';

	// One hidden form per row, outside the tables (a form inside a table
	// cell would be rendered once per layout and its id must be unique).
	let removeFieldForms: Record<string, HTMLFormElement | null> = $state({});
	let deleteEntryForms: Record<string, HTMLFormElement | null> = $state({});

	const c = $derived(data.collection);

	// Spec family declaration (#194). Seeded from the server and re-seeded
	// whenever the stored value changes (after a save or navigation).
	// Writable derived: the user's pick until the stored value changes.
	let familyKey = $derived(data.collection.attributeFamilyKey ?? '');
	let familySaving = $state(false);
	const familyDirty = $derived(familyKey !== (c.attributeFamilyKey ?? ''));
	const declaredFamily = $derived(
		data.specFamilies.find((f) => f.key === c.attributeFamilyKey) ?? null
	);

	/** Which extra config inputs the chosen field type needs. */
	const needsOptions = $derived(newType === 'enum');
	const needsTarget = $derived(newType === 'relation');
	const needsAllowed = $derived(newType === 'component');
	const needsCardinality = $derived(
		newType === 'relation' || newType === 'component' || newType === 'media'
	);
	/** Only document scalars can be promoted to an indexed column. */
	const canPromote = $derived(
		!['relation', 'component', 'json', 'keyvalue', 'richtext', 'media'].includes(newType)
	);

	const componentTargets = $derived(
		data.collectionChoices.filter((x) => x.kind === 'component')
	);
	const relationTargets = $derived(
		data.collectionChoices.filter((x) => x.kind !== 'component')
	);

	type Field = PageData['collection']['fields'][number];
	type Entry = PageData['entries'][number];

	const fieldColumns: Column<Field>[] = $derived([
		{ key: 'apiId', header: m.admin_content_col_api_id(), cell: fieldApiIdCell },
		{ key: 'type', header: m.admin_reg_type(), cell: fieldTypeCell },
		{ key: 'flags', header: m.admin_content_col_flags(), cell: fieldFlagsCell, priority: 2 },
		...(data.canEditSchema
			? [
					{
						key: 'actions',
						header: m.col_actions(),
						align: 'right' as const,
						cell: fieldActionsCell,
					},
				]
			: []),
	]);

	const entryColumns: Column<Entry>[] = $derived([
		{
			key: 'title',
			header: data.displayField ? m.col_title() : m.cms_slug(),
			cell: entryTitleCell,
		},
		{ key: 'status', header: m.admin_reg_status(), cell: entryStatusCell },
		{ key: 'updatedAt', header: m.admin_reg_updated(), cell: entryUpdatedCell, priority: 2 },
		{
			key: 'actions',
			header: m.col_actions(),
			align: 'right',
			cell: entryActionsCell,
			mobile: 'end',
		},
	]);

	// Status tabs with counts; the counts follow the search box.
	const entryViews = $derived<IndexView[]>([
		{ label: m.admin_view_all(), value: '', count: data.entryCounts.all },
		{ label: m.status_draft(), value: 'draft', count: data.entryCounts.draft },
		{ label: m.status_published(), value: 'published', count: data.entryCounts.published },
		{ label: m.status_archived(), value: 'archived', count: data.entryCounts.archived },
	]);

	/** The entry's name in lists and dialogs: title, else slug, else id. */
	const entryName = (e: Entry) => e.title ?? e.slug ?? e.id;
	let reindexing = $state(false);

	const entryHref = (e: Entry) =>
		resolve('/(admin)/admin/content/[collection]/[id]', { collection: c.apiId, id: e.id });

	async function removeField(f: Field) {
		const ok = await confirmAction({
			title: m.admin_delete_named_confirm({ name: f.apiId }),
			body: m.admin_delete_cannot_undo(),
			confirmLabel: m.admin_reg_remove(),
			tone: 'critical',
		});
		if (ok) removeFieldForms[f.apiId]?.requestSubmit();
	}

	async function deleteEntry(e: Entry) {
		const ok = await confirmAction({
			title: m.admin_delete_named_confirm({ name: entryName(e) }),
			body: m.admin_delete_cannot_undo(),
			confirmLabel: m.cms_delete(),
			tone: 'critical',
		});
		if (ok) deleteEntryForms[e.id]?.requestSubmit();
	}

	const fieldActions = (f: Field): MenuAction[] => [
		{ label: m.admin_reg_remove(), icon: Trash2, tone: 'critical', onSelect: () => removeField(f) },
	];

	const entryActions = (e: Entry): MenuAction[] => [
		{ label: m.cms_edit(), href: entryHref(e), icon: Pencil },
		{ label: m.cms_delete(), icon: Trash2, tone: 'critical', onSelect: () => deleteEntry(e) },
	];
</script>

{#snippet fieldApiIdCell(f: Field)}
	<code class="font-mono">{f.apiId}</code>
{/snippet}

{#snippet fieldTypeCell(f: Field)}
	<span class="ink-subdued">{fieldTypeLabel(f.type)}</span>
{/snippet}

{#snippet fieldFlagsCell(f: Field)}
	<div class="flex flex-wrap gap-1">
		{#if f.required}<Badge variant="outline">{m.admin_reg_flag_required()}</Badge>{/if}
		{#if f.localized}<Badge variant="outline">{m.admin_reg_flag_localized()}</Badge>{/if}
		{#if f.unique}<Badge variant="outline">{m.admin_reg_flag_unique()}</Badge>{/if}
		{#if f.promoted}
			<Badge title={m.admin_reg_indexed_title()}>
				<Star class="mr-1 h-3 w-3" />{m.admin_reg_flag_indexed()}
			</Badge>
		{/if}
	</div>
{/snippet}

{#snippet fieldActionsCell(f: Field)}
	<ActionMenu
		items={fieldActions(f)}
		label={m.admin_row_actions({ name: f.apiId })}
		iconOnly
		variant="ghost"
		size="sm"
	/>
{/snippet}

{#snippet entryTitleCell(e: Entry)}
	{#if e.title}
		<span class="block">{e.title}</span>
		{#if e.slug}
			<code class="type-help type-regular ink-subdued block font-mono">{e.slug}</code>
		{/if}
	{:else}
		<code class="font-mono">{e.slug ?? e.id}</code>
	{/if}
{/snippet}

{#snippet entryStatusCell(e: Entry)}
	<StatusBadge domain="content" status={e.status} />
{/snippet}

{#snippet entryUpdatedCell(e: Entry)}
	<span class="ink-subdued" title={formatDateTime(e.updatedAt, getLocale())}>
		{formatDate(e.updatedAt, getLocale())}
	</span>
{/snippet}

{#snippet entryActionsCell(e: Entry)}
	<ActionMenu
		items={entryActions(e)}
		label={m.admin_row_actions({ name: entryName(e) })}
		iconOnly
		variant="ghost"
		size="sm"
	/>
{/snippet}

<svelte:head>
	<title>{c.apiId} — {adminBrand()}</title>
</svelte:head>

{#snippet kindMeta()}
	<Badge variant="outline">{collectionKindLabel(c.kind)}</Badge>
	{#if c.localized}<Badge variant="outline">{m.admin_reg_flag_localized()}</Badge>{/if}
{/snippet}

{#each c.fields as f (f.id)}
	<form
		bind:this={removeFieldForms[f.apiId]}
		method="POST"
		action="?/removeField"
		class="hidden"
		use:enhance
	>
		<input type="hidden" name="apiId" value={f.apiId} />
	</form>
{/each}
{#each data.entries as e (e.id)}
	<form
		bind:this={deleteEntryForms[e.id]}
		method="POST"
		action="?/deleteEntry"
		class="hidden"
		use:enhance
	>
		<input type="hidden" name="id" value={e.id} />
	</form>
{/each}

<Page
	width="wide"
	title={c.apiId}
	backHref={resolve('/(admin)/admin/content')}
	backLabel={m.admin_reg_content_types()}
	titleMeta={kindMeta}
	class="[&_h1]:font-mono"
	primaryAction={c.fields.length > 0
		? {
				label: m.admin_reg_new_entry(),
				icon: Plus,
				href: resolve('/(admin)/admin/content/[collection]/[id]', {
					collection: c.apiId,
					id: 'new',
				}),
			}
		: undefined}
	secondaryActions={data.canEditSchema
		? [{ label: m.admin_reg_add_field(), onSelect: () => (addFieldOpen = true) }]
		: []}
>
	<div class="space-y-[var(--admin-space-section)]">
		{#if form?.error}
			<Banner tone="critical">{form.error}</Banner>
		{/if}
		{#if form?.success && form.message}
			<Banner tone="success">{form.message}</Banner>
		{/if}

		<!-- ── Entries ──────────────────────────────────────────── -->
		<section aria-labelledby="entries-heading" class="space-y-3">
			<h2 id="entries-heading" class="type-heading">{m.admin_content_col_entries()}</h2>
			<IndexTable
				caption={m.admin_content_col_entries()}
				columns={entryColumns}
				rows={data.entries}
				getKey={(e) => e.id}
				rowHref={entryHref}
				rowLabel={entryName}
				views={entryViews}
				searchPlaceholder={data.displayField ? m.admin_entries_search() : m.cms_slug()}
				page={data.entryPage}
				pageSize={data.entryPageSize}
				total={data.entryTotal}
			>
				{#snippet empty()}
					{#if c.fields.length === 0}
						<EmptyState
							size="sm"
							class="border-0"
							title={m.admin_reg_no_entries_title()}
							description={m.admin_reg_add_field_first()}
						>
							{#snippet action()}
								{#if data.canEditSchema}
									<Button onclick={() => (addFieldOpen = true)}>{m.admin_reg_add_field()}</Button>
								{/if}
							{/snippet}
						</EmptyState>
					{:else}
						<EmptyState
							size="sm"
							class="border-0"
							title={m.admin_reg_no_entries_title()}
							description={m.admin_reg_no_entries()}
						>
							{#snippet action()}
								<Button
									href={resolve('/(admin)/admin/content/[collection]/[id]', {
										collection: c.apiId,
										id: 'new',
									})}
								>
									{m.admin_reg_new_entry()}
								</Button>
							{/snippet}
						</EmptyState>
					{/if}
				{/snippet}
			</IndexTable>
			{#if data.displayField && (data.entryCounts.all > 0 || data.entryQuery)}
				<form
					method="POST"
					action="?/rebuildSearchIndex"
					class="flex flex-wrap items-center gap-x-3 gap-y-1"
					use:enhance={() => {
						reindexing = true;
						return async ({ update }) => {
							await update({ reset: false });
							reindexing = false;
						};
					}}
				>
					<p class="type-help ink-subdued min-w-0 flex-1 basis-64">{m.admin_entries_reindex_help()}</p>
					<Button type="submit" variant="outline" size="sm" disabled={reindexing}>
						{reindexing ? m.admin_entries_reindexing() : m.admin_entries_reindex()}
					</Button>
				</form>
			{/if}
		</section>

		<!-- ── Fields ───────────────────────────────────────────── -->
		<Card flush title={`${m.admin_content_col_fields()} (${c.fields.length})`}>
			<DataTable
				bare
				columns={fieldColumns}
				rows={c.fields}
				getKey={(f) => f.id}
				caption={m.admin_content_col_fields()}
			>
				{#snippet empty()}
					<EmptyState size="sm" title={m.admin_reg_no_fields()}>
						{#snippet action()}
							{#if data.canEditSchema}
								<Button variant="outline" onclick={() => (addFieldOpen = true)}>
									{m.admin_reg_add_field()}
								</Button>
							{/if}
						{/snippet}
					</EmptyState>
				{/snippet}
			</DataTable>
		</Card>

		<!-- ── Spec family (#194) ───────────────────────────────── -->
		{#if c.kind !== 'component'}
			<Card title={m.admin_reg_specifications()} description={m.admin_content_spec_family_help()}>
				{#if data.specFamilies.length === 0}
					<p class="type-body ink-subdued">
						{m.admin_content_spec_family_no_families()}
						<a href={resolve('/(admin)/admin/specs')} class="underline underline-offset-2">{m.admin_reg_specs_link()}</a>
					</p>
				{:else if data.canEditSchema}
					<form
						method="POST"
						action="?/setSpecFamily"
						use:enhance={() => {
							familySaving = true;
							return async ({ update }) => {
								await update({ reset: false });
								familySaving = false;
							};
						}}
					>
						<FormField label={m.admin_reg_spec_family()} id="collection-spec-family">
							{#snippet control(a)}
								<Select id={a.id} name="familyKey" bind:value={familyKey} width="medium">
									<option value="">{m.admin_reg_spec_family_none()}</option>
									{#each data.specFamilies as f (f.key)}
										<option value={f.key}>{f.label}</option>
									{/each}
								</Select>
							{/snippet}
						</FormField>
						<SaveBar
							dirty={familyDirty}
							saving={familySaving}
							onDiscard={() => (familyKey = c.attributeFamilyKey ?? '')}
						/>
					</form>
				{:else}
					<p class="type-body">
						{declaredFamily ? declaredFamily.label : m.admin_reg_spec_family_none()}
					</p>
				{/if}
			</Card>
		{/if}
	</div>
</Page>

{#if data.canEditSchema}
	<Modal bind:open={addFieldOpen} title={m.admin_reg_add_a_field()}>
		<form
			id={ADD_FIELD_FORM}
			method="POST"
			action="?/addField"
			use:enhance={() => {
				submitting = true;
				return async ({ result, update }) => {
					await update({ reset: result.type === 'success' });
					submitting = false;
					if (result.type === 'success') {
						addFieldOpen = false;
						newType = 'text';
					}
				};
			}}
			class="space-y-[var(--admin-space-stack)]"
		>
			<div class="grid gap-[var(--admin-space-stack)] sm:grid-cols-2">
				<FormField label={m.admin_content_col_api_id()} required>
					{#snippet control(a)}
						<TextInput
							id={a.id}
							aria-describedby={a.describedBy}
							name="apiId"
							required
							maxlength={63}
							class="font-mono"
						/>
					{/snippet}
				</FormField>
				<FormField label={m.admin_reg_type()}>
					{#snippet control(a)}
						<Select id={a.id} aria-describedby={a.describedBy} name="type" bind:value={newType}>
							{#each data.fieldTypes as t (t)}
								<option value={t}>{fieldTypeLabel(t)}</option>
							{/each}
						</Select>
					{/snippet}
				</FormField>
			</div>

			<FormField label={m.admin_reg_position()}>
				{#snippet control(a)}
					<TextInput
						id={a.id}
						aria-describedby={a.describedBy}
						name="position"
						type="number"
						value="0"
						width="short"
					/>
				{/snippet}
			</FormField>

			{#if needsOptions}
				<FormField label={m.admin_reg_options_csv()} required>
					{#snippet control(a)}
						<TextInput
							id={a.id}
							aria-describedby={a.describedBy}
							name="options"
							required
							placeholder={m.admin_reg_options_placeholder()}
						/>
					{/snippet}
				</FormField>
			{/if}

			{#if needsTarget}
				<FormField label={m.admin_reg_target_type()} required>
					{#snippet control(a)}
						<Select id={a.id} aria-describedby={a.describedBy} name="target" required>
							{#each relationTargets as t (t.apiId)}
								<option value={t.apiId}>{t.apiId}</option>
							{/each}
						</Select>
					{/snippet}
				</FormField>
			{/if}

			{#if needsAllowed}
				<FormField
					label={m.admin_reg_allowed_components()}
					help={m.admin_reg_allowed_components_help()}
					required
				>
					{#snippet control(a)}
						<TextInput
							id={a.id}
							aria-describedby={a.describedBy}
							name="allowed"
							required
							placeholder={componentTargets.map((t) => t.apiId).join(', ') ||
								m.admin_reg_create_component_first()}
						/>
					{/snippet}
				</FormField>
			{/if}

			{#if needsCardinality}
				<FormField label={m.admin_reg_cardinality()}>
					{#snippet control(a)}
						<Select id={a.id} aria-describedby={a.describedBy} name="cardinality">
							<option value="one">{m.admin_reg_cardinality_one()}</option>
							<option value="many">{m.admin_reg_cardinality_many()}</option>
						</Select>
					{/snippet}
				</FormField>
			{/if}

			<div>
				<input type="hidden" name="required" value="false" />
				<CheckboxRow name="required" value="true" label={m.admin_reg_required()} />
				{#if c.localized}
					<input type="hidden" name="localized" value="false" />
					<CheckboxRow name="localized" value="true" label={m.admin_reg_per_locale()} />
				{/if}
				<input type="hidden" name="unique" value="false" />
				<CheckboxRow name="unique" value="true" label={m.admin_reg_unique()} />
				{#if canPromote}
					<input type="hidden" name="promoted" value="false" />
					<CheckboxRow
						name="promoted"
						value="true"
						label={m.admin_reg_indexed()}
						description={m.admin_reg_indexed_help()}
					/>
				{/if}
			</div>
		</form>

		{#snippet footer()}
			<Button type="button" variant="outline" onclick={() => (addFieldOpen = false)}>
				{m.cms_cancel()}
			</Button>
			<Button type="submit" form={ADD_FIELD_FORM} disabled={submitting}>
				{submitting ? m.admin_reg_adding() : m.admin_reg_add_field()}
			</Button>
		{/snippet}
	</Modal>
{/if}
