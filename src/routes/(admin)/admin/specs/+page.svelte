<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import {
		Badge,
		Banner,
		Button,
		Card,
		CheckboxRow,
		DataTable,
		EmptyState,
		FormField,
		Page,
		Section,
		Select,
		TextInput,
		Textarea,
		type Column
	} from '$lib/components/admin/kit';
	import { Plus } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let submitting = $state(false);
	let confirmFor = $state<string | null>(null);
	let newDataType = $state('text');

	type Attr = PageData['attributes'][number];

	const TYPE_LABEL: Record<string, () => string> = {
		text: m.admin_specs_type_text,
		number: m.admin_specs_type_number,
		measurement: m.admin_specs_type_measurement,
		select: m.admin_specs_type_select,
		multiselect: m.admin_specs_type_multiselect,
		boolean: m.admin_specs_type_boolean
	};
	const typeLabel = (t: string) => TYPE_LABEL[t]?.() ?? t;

	const columns: Column<Attr>[] = [
		{ key: 'key', header: m.admin_specs_col_key(), cell: keyCell },
		{ key: 'dataType', header: m.admin_specs_col_type(), cell: typeCell },
		{ key: 'unit', header: m.admin_specs_unit_family(), cell: unitCell },
		{ key: 'optionCount', header: m.admin_specs_options(), align: 'right', numeric: true, cell: optionsCell },
		{ key: 'families', header: m.admin_specs_col_families(), cell: familiesCell },
		{ key: 'actions', header: m.col_actions(), align: 'right', class: 'w-44', cell: actionsCell }
	];
</script>

{#snippet keyCell(a: Attr)}
	<code class="font-mono font-medium">{a.key}</code>
	{#if a.groupKey}
		<div class="type-help ink-subdued mt-0.5">{m.admin_specs_group_prefix({ group: a.groupKey })}</div>
	{/if}
{/snippet}

{#snippet typeCell(a: Attr)}
	<span class="type-help ink-subdued">{typeLabel(a.dataType)}</span>
{/snippet}

{#snippet unitCell(a: Attr)}
	{#if a.measureFamily}
		{a.measureFamily}
		<span class="type-help ink-subdued">({a.standardUnit})</span>
	{:else}
		<span class="text-muted-foreground">—</span>
	{/if}
{/snippet}

{#snippet optionsCell(a: Attr)}
	{#if a.optionCount > 0}{a.optionCount}{:else}<span class="text-muted-foreground">—</span>{/if}
{/snippet}

{#snippet familiesCell(a: Attr)}
	{#if a.families.length > 0}
		<div class="flex flex-wrap gap-1">
			{#each a.families as f (f)}
				<Badge status={f} label={f} tone="neutral" />
			{/each}
		</div>
	{:else}
		<span class="type-help ink-subdued">{m.admin_specs_unused()}</span>
	{/if}
{/snippet}

{#snippet actionsCell(a: Attr)}
	{#if data.canManage}
		<div class="flex items-center justify-end gap-1">
			{#if confirmFor === a.key}
				<form
					method="POST"
					action="?/deleteAttribute"
					use:enhance={() => {
						return async ({ update }) => {
							confirmFor = null;
							await update();
						};
					}}
					class="flex items-center gap-1"
				>
					<input type="hidden" name="key" value={a.key} />
					<TextInput name="confirm" placeholder={a.key} aria-label={m.admin_content_confirm()} class="w-28" required />
					<Button type="submit" variant="destructive" size="sm">{m.admin_content_confirm()}</Button>
				</form>
			{:else}
				<Button
					variant="ghost"
					size="sm"
					class="text-destructive"
					onclick={() => (confirmFor = a.key)}
				>
					{m.cms_delete()}
				</Button>
			{/if}
		</div>
	{/if}
{/snippet}

<svelte:head>
	<title>{m.admin_nav_specs()} — {adminBrand()}</title>
</svelte:head>

<Page
	width="wide"
	title={m.admin_nav_specs()}
	description={m.admin_specs_help()}
	backHref={resolve('/(admin)/admin/settings')}
	backLabel={m.cms_settings()}
>
	<div class="space-y-[var(--admin-space-section)]">
		{#if form?.error}
			<Banner tone="critical">{form.error}</Banner>
		{/if}
		{#if form?.success && form.message}
			<Banner tone="success">{form.message}</Banner>
		{/if}

		{#if data.canManage}
			<Card title={m.admin_specs_new_attribute()}>
				<form
					method="POST"
					action="?/createAttribute"
					use:enhance={() => {
						submitting = true;
						return async ({ update }) => {
							await update({ reset: true });
							submitting = false;
						};
					}}
					class="space-y-[var(--admin-space-stack)]"
				>
					<div class="grid grid-cols-1 gap-[var(--admin-space-stack)] sm:grid-cols-2">
						<FormField label={m.admin_specs_col_key()} help={m.admin_specs_key_help()} required>
							{#snippet control(a)}
								<TextInput id={a.id} aria-describedby={a.describedBy} name="key" required maxlength={63} placeholder="flow_rate" />
							{/snippet}
						</FormField>
						<FormField label={m.admin_specs_data_type()}>
							{#snippet control(a)}
								<Select id={a.id} name="dataType" bind:value={newDataType}>
									<option value="text">{m.admin_specs_type_text()}</option>
									<option value="number">{m.admin_specs_type_number()}</option>
									<option value="measurement">{m.admin_specs_type_measurement_option()}</option>
									<option value="select">{m.admin_specs_type_select_option()}</option>
									<option value="multiselect">{m.admin_specs_type_multiselect_option()}</option>
									<option value="boolean">{m.admin_specs_type_boolean()}</option>
								</Select>
							{/snippet}
						</FormField>
					</div>

					{#if newDataType === 'measurement'}
						<FormField label={m.admin_specs_unit_family()} help={m.admin_specs_measure_help()} required>
							{#snippet control(a)}
								<Select id={a.id} aria-describedby={a.describedBy} name="measureFamily" required>
									{#each data.measureFamilies as f (f.key)}
										<option value={f.key}>{m.admin_specs_stored_as({ family: f.key, unit: f.standardUnit })}</option>
									{/each}
								</Select>
							{/snippet}
						</FormField>
					{/if}

					{#if newDataType === 'select' || newDataType === 'multiselect'}
						<FormField label={m.admin_specs_options()} help={m.admin_specs_options_help()} required>
							{#snippet control(a)}
								<Textarea
									id={a.id}
									aria-describedby={a.describedBy}
									name="options"
									required
									rows={3}
									placeholder="oil_free, air_cooled, water_cooled"
								/>
							{/snippet}
						</FormField>
					{/if}

					<div class="grid grid-cols-1 gap-[var(--admin-space-stack)] sm:grid-cols-3">
						<FormField label={m.admin_specs_label_en()}>
							{#snippet control(a)}
								<TextInput id={a.id} name="labelEn" maxlength={200} placeholder="Flow rate" />
							{/snippet}
						</FormField>
						<FormField label={m.admin_specs_label_th()}>
							{#snippet control(a)}
								<TextInput id={a.id} name="labelTh" maxlength={200} placeholder="อัตราการไหล" />
							{/snippet}
						</FormField>
						<FormField label={m.admin_specs_group_optional()}>
							{#snippet control(a)}
								<TextInput id={a.id} name="groupKey" maxlength={63} placeholder="performance" />
							{/snippet}
						</FormField>
					</div>

					<div class="flex justify-end">
						<Button type="submit" disabled={submitting}>
							<Plus aria-hidden="true" />
							{submitting ? m.shop_admin_creating() : m.admin_specs_create_attribute()}
						</Button>
					</div>
				</form>
			</Card>
		{/if}

		<Card title={m.admin_specs_attributes_count({ count: String(data.attributes.length) })} flush>
			{#if data.attributes.length === 0}
				<div class="px-[var(--admin-space-card)] pb-[var(--admin-space-card)]">
					<EmptyState
						size="sm"
						title={m.admin_specs_attributes_empty()}
						description={data.canManage ? m.admin_specs_create_above() : undefined}
					/>
				</div>
			{:else}
				<DataTable {columns} rows={data.attributes} getKey={(a) => a.key} caption={m.admin_specs_attributes_caption()} bare />
			{/if}
		</Card>

		<Card
			title={m.admin_specs_families_count({ count: String(data.families.length) })}
			description={m.admin_specs_families_help()}
			flush
		>
			{#if data.canManage}
				<Section title={m.admin_specs_create_family()}>
					<form
						method="POST"
						action="?/createFamily"
						use:enhance={() => {
							return async ({ update }) => {
								await update({ reset: true });
							};
						}}
						class="space-y-[var(--admin-space-stack)]"
					>
						<div class="grid grid-cols-1 gap-[var(--admin-space-stack)] sm:grid-cols-3">
							<FormField label={m.admin_specs_col_key()} required>
								{#snippet control(a)}
									<TextInput id={a.id} name="key" required maxlength={63} placeholder="vacuum_pump" />
								{/snippet}
							</FormField>
							<FormField label={m.admin_specs_label_en()}>
								{#snippet control(a)}
									<TextInput id={a.id} name="labelEn" maxlength={200} placeholder="Vacuum pump" />
								{/snippet}
							</FormField>
							<FormField label={m.admin_specs_label_th()}>
								{#snippet control(a)}
									<TextInput id={a.id} name="labelTh" maxlength={200} />
								{/snippet}
							</FormField>
						</div>
						<FormField label={m.admin_content_description_internal()}>
							{#snippet control(a)}
								<TextInput id={a.id} name="description" maxlength={200} />
							{/snippet}
						</FormField>
						<div class="flex justify-end">
							<Button type="submit">
								<Plus aria-hidden="true" />
								{m.admin_specs_create_family()}
							</Button>
						</div>
					</form>
				</Section>
			{/if}

			{#if data.families.length === 0}
				<Section>
					<EmptyState
						size="sm"
						title={m.admin_specs_families_empty()}
						description={data.canManage ? m.admin_specs_families_create_above() : undefined}
					/>
				</Section>
			{/if}

			{#each data.families as family (family.key)}
				<Section>
					<div>
						<code class="type-label font-mono">{family.key}</code>
						{#if family.description}
							<p class="type-help ink-subdued mt-0.5">{family.description}</p>
						{/if}
					</div>

					{#if family.attributes.length > 0}
						<ol class="space-y-1">
							{#each family.attributes as fa (fa.key)}
								<li class="type-body flex flex-wrap items-center gap-2">
									<span class="type-help ink-subdued w-8 text-right tabular-nums">
										{fa.sortOrder}
									</span>
									<code class="font-mono">{fa.key}</code>
									<span class="type-help ink-subdued">{typeLabel(fa.dataType)}</span>
									{#if fa.required}<Badge status="required" label={m.admin_specs_required()} tone="neutral" />{/if}
									{#if fa.isVariantAxis}<Badge status="axis" label={m.admin_specs_variant_axis()} tone="info" />{/if}
								</li>
							{/each}
						</ol>
					{:else}
						<p class="type-body ink-subdued">{m.admin_specs_family_no_attributes()}</p>
					{/if}

					{#if data.canManage}
						<form
							method="POST"
							action="?/addToFamily"
							use:enhance={() => {
								return async ({ update }) => {
									await update({ reset: true });
								};
							}}
							class="grid grid-cols-1 items-end gap-3 border-t border-border pt-3 sm:flex sm:flex-wrap"
						>
							<input type="hidden" name="familyKey" value={family.key} />
							<FormField label={m.admin_specs_attribute()} id="add-attr-{family.key}" class="sm:w-56">
								{#snippet control(a)}
									<Select id={a.id} name="attributeKey" required>
										{#each data.attributeKeys as key (key)}
											<option value={key}>{key}</option>
										{/each}
									</Select>
								{/snippet}
							</FormField>
							<FormField label={m.admin_specs_sort_order()} id="add-sort-{family.key}">
								{#snippet control(a)}
									<TextInput id={a.id} name="sortOrder" type="number" value="0" width="short" />
								{/snippet}
							</FormField>
							<CheckboxRow name="required" value="true" label={m.admin_specs_required()} />
							<CheckboxRow name="isVariantAxis" value="true" label={m.admin_specs_variant_axis()} />
							<Button type="submit" variant="outline" disabled={data.attributeKeys.length === 0}>
								<Plus aria-hidden="true" />
								{m.admin_specs_add()}
							</Button>
						</form>
					{/if}
				</Section>
			{/each}
		</Card>
	</div>
</Page>
