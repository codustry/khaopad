<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import {
		ActionMenu,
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
	import { ArrowDown, ArrowUp, FileUp, Pencil, Plus, Trash2, X } from '@lucide/svelte';
	import Modal from '$lib/components/admin/Modal.svelte';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let submitting = $state(false);
	let confirmFor = $state<string | null>(null);
	let newDataType = $state('text');
	/** Attribute being renamed (#194), or null when the dialog is shut. */
	let renameFor = $state<Attr | null>(null);
	let renameOpen = $state(false);
	let renameValue = $state('');
	let renaming = $state(false);
	const RENAME_FORM = 'specs-rename-form';

	function openRename(a: Attr) {
		renameFor = a;
		renameValue = a.keyHint?.suggestedKey ?? a.key;
		renameOpen = true;
	}

	type Location = {
		label: string;
		kind: 'entry' | 'shop_product' | null;
		collection: string | null;
		id: string;
	};
	const blockedAt = $derived<Location[]>(
		form && 'blockedAt' in form && Array.isArray(form.blockedAt) ? (form.blockedAt as Location[]) : []
	);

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
		{ key: 'dataType', header: m.admin_specs_col_type(), cell: typeCell, priority: 2 },
		{ key: 'unit', header: m.admin_specs_unit_family(), cell: unitCell, priority: 3 },
		{ key: 'optionCount', header: m.admin_specs_options(), align: 'right', numeric: true, cell: optionsCell, priority: 4 },
		{ key: 'valueCount', header: m.admin_specs_col_values(), align: 'right', numeric: true, cell: valuesCell, priority: 2 },
		{ key: 'families', header: m.admin_specs_col_families(), cell: familiesCell, priority: 3 },
		{ key: 'actions', header: m.col_actions(), align: 'right', cell: actionsCell }
	];
</script>

{#snippet keyCell(a: Attr)}
	<code class="font-mono font-medium">{a.key}</code>
	{#if a.groupKey}
		<div class="type-help ink-subdued mt-0.5">{m.admin_specs_group_prefix({ group: a.groupKey })}</div>
	{/if}
	{#if a.keyHint}
		<!-- Key-hygiene hint (#194): a context baked into the key. -->
		<div class="type-help mt-0.5 text-[color:var(--admin-attention-text)]" data-key-hint={a.key}>
			{m.admin_specs_key_hint({ suffix: a.keyHint.suffix, key: a.keyHint.suggestedKey })}
		</div>
	{/if}
{/snippet}

{#snippet valuesCell(a: Attr)}
	{#if a.valueCount > 0}{a.valueCount}{:else}<span class="text-muted-foreground">0</span>{/if}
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
				<!-- One ⋯ menu per row (kit rule), so the table fits at 375 px. -->
				<ActionMenu
					items={[
						{ label: m.admin_specs_rename(), icon: Pencil, onSelect: () => openRename(a) },
						{ label: m.cms_delete(), icon: Trash2, tone: 'critical', onSelect: () => (confirmFor = a.key) }
					]}
					label={m.admin_row_actions({ name: a.key })}
					iconOnly
					variant="ghost"
					size="sm"
				/>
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
	secondaryActions={[
		{ label: m.admin_spec_csv_entries_link(), icon: FileUp, href: resolve('/(admin)/admin/specs/import') }
	]}
>
	<div class="space-y-[var(--admin-space-section)]">
		{#if form?.error}
			<Banner tone="critical">
				{form.error}
				{#if blockedAt.length > 0}
					<!-- Where the values live (#194), so they can be cleared. -->
					<ul class="mt-2 list-disc space-y-1 ps-5">
						{#each blockedAt as item (item.label)}
							<li>
								{#if item.kind === 'entry' && item.collection}
									<a
										href={resolve('/(admin)/admin/content/[collection]/[id]', {
											collection: item.collection,
											id: item.id
										})}
										class="underline underline-offset-2">{item.label}</a
									>
								{:else if item.kind === 'shop_product'}
									<a
										href={resolve('/(admin)/admin/shop/products/[id]', { id: item.id })}
										class="underline underline-offset-2">{item.label}</a
									>
								{:else}
									<code class="font-mono">{item.label}</code>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</Banner>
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

		{#if data.shopEnabled && data.families.length > 0}
			<!-- #194: what shop products inherit, like a content type's family. -->
			<Card title={m.admin_specs_shop_family_title()} description={m.admin_specs_shop_family_help()}>
				<form method="POST" action="?/setShopFamily" use:enhance class="flex flex-col gap-3 sm:flex-row sm:items-end">
					<FormField label={m.admin_specs_shop_family_label()} id="shop-spec-family">
						{#snippet control(a)}
							<Select id={a.id} name="familyKey" width="medium" disabled={!data.canManage}>
								<option value="" selected={!data.shopFamilyKey}>{m.admin_reg_spec_family_none()}</option>
								{#each data.families as f (f.key)}
									<option value={f.key} selected={data.shopFamilyKey === f.key}>{f.key}</option>
								{/each}
							</Select>
						{/snippet}
					</FormField>
					{#if data.canManage}
						<Button type="submit" variant="outline">{m.admin_reg_spec_family_apply()}</Button>
					{/if}
				</form>
				<p class="type-help">
					<a href={resolve('/(admin)/admin/shop/products/import-specs')} class="underline underline-offset-2">
						{m.shop_spec_csv_title()}
					</a>
				</p>
			</Card>
		{/if}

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
						<ol class="divide-y divide-border">
							{#each family.attributes as fa, i (fa.key)}
								<li class="type-body flex flex-wrap items-center gap-2 py-1" data-family-attr="{family.key}:{fa.key}">
									<span class="type-help ink-subdued w-6 text-right tabular-nums">{i + 1}</span>
									<code class="font-mono">{fa.key}</code>
									<span class="type-help ink-subdued">{typeLabel(fa.dataType)}</span>
									{#if fa.required}<Badge status="required" label={m.admin_specs_required()} tone="neutral" />{/if}
									{#if fa.isVariantAxis}<Badge status="axis" label={m.admin_specs_variant_axis()} tone="info" />{/if}
									{#if data.canManage}
										<!-- Up/down rather than drag: works by touch at 375 px and by keyboard. -->
										<div class="ms-auto flex items-center gap-1">
											<form method="POST" action="?/moveInFamily" use:enhance>
												<input type="hidden" name="familyKey" value={family.key} />
												<input type="hidden" name="attributeKey" value={fa.key} />
												<input type="hidden" name="direction" value="up" />
												<Button
													type="submit"
													variant="ghost"
													size="icon-sm"
													disabled={i === 0}
													aria-label={m.admin_specs_move_up({ key: fa.key })}
												>
													<ArrowUp aria-hidden="true" />
												</Button>
											</form>
											<form method="POST" action="?/moveInFamily" use:enhance>
												<input type="hidden" name="familyKey" value={family.key} />
												<input type="hidden" name="attributeKey" value={fa.key} />
												<input type="hidden" name="direction" value="down" />
												<Button
													type="submit"
													variant="ghost"
													size="icon-sm"
													disabled={i === family.attributes.length - 1}
													aria-label={m.admin_specs_move_down({ key: fa.key })}
												>
													<ArrowDown aria-hidden="true" />
												</Button>
											</form>
											<form method="POST" action="?/removeFromFamily" use:enhance>
												<input type="hidden" name="familyKey" value={family.key} />
												<input type="hidden" name="attributeKey" value={fa.key} />
												<Button
													type="submit"
													variant="ghost"
													size="icon-sm"
													aria-label={m.admin_specs_remove_from_family({ key: fa.key, family: family.key })}
												>
													<X aria-hidden="true" />
												</Button>
											</form>
										</div>
									{/if}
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

{#if data.canManage}
	<Modal
		bind:open={renameOpen}
		title={m.admin_specs_rename_title({ key: renameFor?.key ?? '' })}
		description={m.admin_specs_rename_help()}
	>
		<form
			id={RENAME_FORM}
			method="POST"
			action="?/renameAttribute"
			use:enhance={() => {
				renaming = true;
				return async ({ result, update }) => {
					await update();
					renaming = false;
					if (result.type === 'success') renameOpen = false;
				};
			}}
			class="space-y-[var(--admin-space-stack)]"
		>
			<input type="hidden" name="key" value={renameFor?.key ?? ''} />
			<FormField label={m.admin_specs_rename_new_key()} help={m.admin_specs_key_help()} required id="rename-new-key">
				{#snippet control(a)}
					<TextInput
						id={a.id}
						aria-describedby={a.describedBy}
						name="newKey"
						required
						maxlength={63}
						pattern="[a-z](?:_?[a-z0-9])*"
						autocomplete="off"
						class="font-mono"
						bind:value={renameValue}
					/>
				{/snippet}
			</FormField>
			{#if renameFor && renameFor.valueCount > 0}
				<p class="type-help ink-subdued">
					{m.admin_specs_rename_values_follow({ count: String(renameFor.valueCount) })}
				</p>
			{/if}
		</form>
		{#snippet footer()}
			<Button type="button" variant="outline" onclick={() => (renameOpen = false)}>{m.cms_cancel()}</Button>
			<Button type="submit" form={RENAME_FORM} disabled={renaming || renameValue === renameFor?.key}>
				{m.admin_specs_rename()}
			</Button>
		{/snippet}
	</Modal>
{/if}
