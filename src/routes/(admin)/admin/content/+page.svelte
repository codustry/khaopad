<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { Layers, Box, Pencil, Plus, Trash2 } from '@lucide/svelte';
	import { Badge } from '$lib/components/ui';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import {
		Page,
		Card,
		DataTable,
		FormField,
		TextInput,
		Select,
		CheckboxRow,
		Banner,
		Button,
		ActionMenu,
		EmptyState
	} from '$lib/components/admin/kit';
	import Modal from '$lib/components/admin/Modal.svelte';
	import { collectionKindLabel } from '$lib/components/admin/field-type-labels';
	import type { Column, MenuAction } from '$lib/components/admin';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let submitting = $state(false);
	let createOpen = $state(false);
	/** The type whose delete dialog is open (retype its API ID to confirm). */
	let deleting = $state<string | null>(null);
	let deleteOpen = $state(false);

	const CREATE_FORM = 'content-type-create';
	const DELETE_FORM = 'content-type-delete';
	const KIND_ICON = { collection: Layers, single: Box, component: Box };

	type Collection = PageData['collections'][number];

	const columns: Column<Collection>[] = [
		{ key: 'apiId', header: m.admin_content_col_api_id(), cell: apiIdCell },
		{ key: 'kind', header: m.admin_content_col_kind(), cell: kindCell, priority: 2 },
		{
			key: 'fieldCount',
			header: m.admin_content_col_fields(),
			align: 'right',
			numeric: true,
			cell: fieldsCell,
			priority: 2
		},
		{ key: 'entryCount', header: m.admin_content_col_entries(), align: 'right', numeric: true },
		{ key: 'flags', header: m.admin_content_col_flags(), cell: flagsCell, priority: 3 },
		{ key: 'actions', header: m.col_actions(), align: 'right', cell: actionsCell }
	];

	function rowActions(c: Collection): MenuAction[] {
		const items: MenuAction[] = [
			{
				label: m.admin_content_manage(),
				href: resolve('/(admin)/admin/content/[collection]', { collection: c.apiId }),
				icon: Pencil
			}
		];
		if (!c.system && data.canManageTypes) {
			items.push({
				label: m.cms_delete(),
				icon: Trash2,
				tone: 'critical',
				onSelect: () => {
					deleting = c.apiId;
					deleteOpen = true;
				}
			});
		}
		return items;
	}
</script>

{#snippet apiIdCell(c: Collection)}
	{@const Icon = KIND_ICON[c.kind] ?? Layers}
	<span class="flex items-center gap-2">
		<Icon class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
		<code class="font-mono font-medium">{c.apiId}</code>
	</span>
	{#if c.description}
		<span class="type-help ink-subdued mt-0.5 block">{c.description}</span>
	{/if}
{/snippet}

{#snippet kindCell(c: Collection)}
	<span class="ink-subdued">{collectionKindLabel(c.kind)}</span>
{/snippet}

{#snippet fieldsCell(c: Collection)}
	{c.fieldCount}
	{#if c.promotedCount > 0}
		<span
			class="text-muted-foreground"
			title={m.admin_content_promoted_title({ count: String(c.promotedCount) })}
		>
			({c.promotedCount}★)
		</span>
	{/if}
{/snippet}

{#snippet flagsCell(c: Collection)}
	<span class="flex flex-wrap gap-1">
		{#if c.localized}<Badge variant="outline">i18n</Badge>{/if}
		{#if c.draftPublish}<Badge variant="outline">{m.admin_content_flag_draft()}</Badge>{/if}
		{#if c.system}<Badge>{m.admin_content_flag_system()}</Badge>{/if}
	</span>
{/snippet}

{#snippet actionsCell(c: Collection)}
	<ActionMenu
		items={rowActions(c)}
		label={m.admin_row_actions({ name: c.apiId })}
		iconOnly
		variant="ghost"
		size="sm"
	/>
{/snippet}

<svelte:head>
	<title>{m.admin_nav_content_types()} — {adminBrand()}</title>
</svelte:head>

<Page
	width="wide"
	title={m.admin_nav_content_types()}
	description={m.admin_content_help()}
	backHref={resolve('/(admin)/admin/settings')}
	backLabel={m.cms_settings()}
	primaryAction={data.canManageTypes
		? { label: m.admin_content_new(), icon: Plus, onSelect: () => (createOpen = true) }
		: undefined}
>
	<div class="space-y-[var(--admin-space-section)]">
		{#if form?.error}
			<Banner tone="critical">{form.error}</Banner>
		{/if}
		{#if form?.success && form.message}
			<Banner tone="success">{form.message}</Banner>
		{/if}
		{#if form && 'warning' in form && form.warning}
			<Banner tone="attention">{form.warning}</Banner>
		{/if}

		<Card
			flush
			title={m.admin_content_existing({ count: String(data.collections.length) })}
			description={m.admin_content_promoted_budget({
				used: String(data.promotionBudget.used),
				max: String(data.promotionBudget.max)
			}) + (data.promotionBudget.remaining <= 5 ? ` ${m.admin_content_near_limit()}` : '')}
		>
			<DataTable
				bare
				{columns}
				rows={data.collections}
				getKey={(c) => c.id}
				rowHref={(c) => resolve('/(admin)/admin/content/[collection]', { collection: c.apiId })}
				caption={m.admin_nav_content_types()}
			>
				{#snippet empty()}
					<EmptyState
						size="sm"
						title={m.admin_content_empty_title()}
						description={m.admin_content_empty()}
					>
						{#snippet action()}
							{#if data.canManageTypes}
								<Button onclick={() => (createOpen = true)}>{m.admin_content_new()}</Button>
							{/if}
						{/snippet}
					</EmptyState>
				{/snippet}
			</DataTable>
		</Card>
	</div>
</Page>

{#if data.canManageTypes}
	<Modal bind:open={createOpen} title={m.admin_content_new()}>
		<form
			id={CREATE_FORM}
			method="POST"
			action="?/createCollection"
			use:enhance={() => {
				submitting = true;
				return async ({ result, update }) => {
					await update({ reset: result.type === 'success' });
					submitting = false;
					if (result.type === 'success') createOpen = false;
				};
			}}
			class="space-y-[var(--admin-space-stack)]"
		>
			<div class="grid gap-[var(--admin-space-stack)] sm:grid-cols-2">
				<FormField label={m.admin_content_col_api_id()} help={m.admin_content_api_id_help()} required>
					{#snippet control(a)}
						<TextInput
							id={a.id}
							aria-describedby={a.describedBy}
							name="apiId"
							required
							maxlength={63}
							placeholder="product_line"
							class="font-mono"
						/>
					{/snippet}
				</FormField>
				<FormField label={m.admin_content_col_kind()}>
					{#snippet control(a)}
						<Select id={a.id} aria-describedby={a.describedBy} name="kind">
							<option value="collection">{m.admin_content_kind_collection()}</option>
							<option value="single">{m.admin_content_kind_single()}</option>
							<option value="component">{m.admin_content_kind_component()}</option>
						</Select>
					{/snippet}
				</FormField>
			</div>

			<FormField label={m.admin_content_description_internal()} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} name="description" maxlength={200} />
				{/snippet}
			</FormField>

			<div>
				<input type="hidden" name="localized" value="false" />
				<CheckboxRow name="localized" value="true" checked label={m.admin_content_localized()} />
				<input type="hidden" name="draftPublish" value="false" />
				<CheckboxRow
					name="draftPublish"
					value="true"
					checked
					label={m.admin_content_draft_publish()}
				/>
			</div>
		</form>

		{#snippet footer()}
			<Button type="button" variant="outline" onclick={() => (createOpen = false)}>
				{m.cms_cancel()}
			</Button>
			<Button type="submit" form={CREATE_FORM} disabled={submitting}>
				{submitting ? m.shop_admin_creating() : m.cms_create()}
			</Button>
		{/snippet}
	</Modal>

	<Modal
		bind:open={deleteOpen}
		title={m.admin_content_delete_title({ name: deleting ?? '' })}
		description={m.admin_content_delete_body()}
		onClose={() => (deleting = null)}
	>
		<form
			id={DELETE_FORM}
			method="POST"
			action="?/deleteCollection"
			use:enhance={() => {
				return async ({ update }) => {
					deleteOpen = false;
					deleting = null;
					await update();
				};
			}}
		>
			<input type="hidden" name="apiId" value={deleting ?? ''} />
			<FormField label={m.admin_content_delete_retype({ name: deleting ?? '' })} required>
				{#snippet control(a)}
					<TextInput
						id={a.id}
						aria-describedby={a.describedBy}
						name="confirm"
						placeholder={deleting ?? ''}
						required
						autocomplete="off"
						class="font-mono"
					/>
				{/snippet}
			</FormField>
		</form>

		{#snippet footer()}
			<Button type="button" variant="outline" onclick={() => (deleteOpen = false)}>
				{m.cms_cancel()}
			</Button>
			<Button type="submit" form={DELETE_FORM} variant="destructive">{m.cms_delete()}</Button>
		{/snippet}
	</Modal>
{/if}
