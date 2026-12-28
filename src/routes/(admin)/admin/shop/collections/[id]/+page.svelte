<script lang="ts">
	/**
	 * Collection editor.
	 *
	 * Follows the product editor's idioms deliberately: a `default`
	 * width two-column page (status and URL in the side column), EN/TH
	 * behind one LocaleTabs switch, one `?/save` form, a DirtyState-driven
	 * SaveBar wired by `formId` so ⌘S works, and a navigate-away guard.
	 *
	 * Membership is one list with Remove plus an "Add products" picker
	 * (Shopify pattern). Both only change `memberIds`; the hidden inputs
	 * submit the complete desired set to `?/save`, which the server
	 * replaces wholesale.
	 */
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import { Trash2 } from '@lucide/svelte';
	import { page } from '$app/state';
	import { Plus } from '@lucide/svelte';
	import {
		DirtyState,
		guardUnsavedChanges,
		confirmAction,
		LocaleTabs,
		ResourcePicker,
		ResourceLayout,
		type MenuAction
	} from '$lib/components/admin';
	import { Badge, Banner, Card, FormField, List, Page, SaveBar, Select, Stack, Textarea, TextInput, Button } from '$lib/components/admin/kit';
	import SeoPanel from '$lib/components/admin/SeoPanel.svelte';
	import { getLocale } from '$lib/paraglide/runtime';
	import { localizedTitle } from '$lib/i18n/localized-title';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import type { PageData, ActionData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const collection = $derived(data.collection);

	// Seeded once from the loaded collection — re-seeding on prop
	// changes would clobber in-progress edits (same note as the product
	// editor / ArticleForm).
	const initialValues = () => ({
		titleEn: data.localizations['en']?.title ?? '',
		descEn: data.localizations['en']?.descriptionMarkdown ?? '',
		titleTh: data.localizations['th']?.title ?? '',
		descTh: data.localizations['th']?.descriptionMarkdown ?? '',
		// Search listing (0051). English also picks up the legacy
		// collection-level value it replaces; Thai never inherits it.
		seoTitleEn: data.localizations['en']?.seoTitle ?? data.collection.seoTitle ?? '',
		seoDescEn:
			data.localizations['en']?.seoDescription ?? data.collection.seoDescription ?? '',
		seoTitleTh: data.localizations['th']?.seoTitle ?? '',
		seoDescTh: data.localizations['th']?.seoDescription ?? '',
		slug: data.collection.slug,
		status: data.collection.status as string,
		memberIds: [...data.memberIds]
	});
	const seed = initialValues();

	let titleEn = $state(seed.titleEn);
	let descEn = $state(seed.descEn);
	let titleTh = $state(seed.titleTh);
	let descTh = $state(seed.descTh);
	let seoTitleEn = $state(seed.seoTitleEn);
	let seoDescEn = $state(seed.seoDescEn);
	let seoTitleTh = $state(seed.seoTitleTh);
	let seoDescTh = $state(seed.seoDescTh);
	let slug = $state(seed.slug);
	let status = $state(seed.status);
	let memberIds = $state(seed.memberIds);
	let saving = $state(false);

	let pickerOpen = $state(false);
	let activeLocale = $state('en');
	let deleteForm = $state<HTMLFormElement | null>(null);

	// Titles for every product the page knows: the picker's 200 plus any
	// saved member outside them (resolved by the server).
	const productInfo = $derived(
		new Map([
			...data.products.map((p) => [p.id, { title: p.title, status: 'active' }] as const),
			...data.allProducts.map((p) => [p.id, { title: p.title, status: p.status }] as const)
		])
	);
	function removeMember(id: string) {
		memberIds = memberIds.filter((m) => m !== id);
	}
	// The picker hands back the whole selection: keep the existing order
	// for products still picked and append the new ones.
	function pickMembers(ids: string[]) {
		const picked = new Set(ids);
		const kept = memberIds.filter((id) => picked.has(id));
		memberIds = [...kept, ...ids.filter((id) => !kept.includes(id))];
	}

	const isAdmin = $derived(
		page.data.user?.role === 'admin' || page.data.user?.role === 'super_admin'
	);

	const snapshot = () =>
		JSON.stringify([
			titleEn,
			descEn,
			titleTh,
			descTh,
			seoTitleEn,
			seoDescEn,
			seoTitleTh,
			seoDescTh,
			slug,
			status,
			[...memberIds].sort()
		]);
	const dirty = new DirtyState(snapshot());
	$effect(() => dirty.update(snapshot()));
	guardUnsavedChanges(() => dirty.dirty, m.admin_leave_confirm());

	function discard() {
		const fresh = initialValues();
		titleEn = fresh.titleEn;
		descEn = fresh.descEn;
		titleTh = fresh.titleTh;
		descTh = fresh.descTh;
		seoTitleEn = fresh.seoTitleEn;
		seoDescEn = fresh.seoDescEn;
		seoTitleTh = fresh.seoTitleTh;
		seoDescTh = fresh.seoDescTh;
		slug = fresh.slug;
		status = fresh.status;
		memberIds = fresh.memberIds;
		dirty.reset(snapshot());
	}

	// The header shows the title in the admin's language, like the
	// collections list does; English is the fallback.
	const headTitle = $derived(
		localizedTitle({ en: { title: titleEn }, th: { title: titleTh } }, getLocale()) ||
			collection.slug
	);

	const localeStates = $derived([
		{
			code: 'en',
			label: m.admin_article_content_en(),
			state: titleEn.trim() ? ('complete' as const) : ('missing' as const)
		},
		{
			code: 'th',
			label: m.admin_article_content_th(),
			state: titleTh.trim() ? ('complete' as const) : ('untranslated' as const)
		}
	]);

	async function deleteCollection() {
		const ok = await confirmAction({
			title: m.admin_collection_delete_confirm({ title: headTitle }),
			body: m.admin_collection_delete_help(),
			confirmLabel: m.shop_admin_delete(),
			tone: 'critical'
		});
		if (ok) {
			dirty.beginSave();
			deleteForm?.requestSubmit();
		}
	}
	const moreActions = $derived<MenuAction[]>(
		isAdmin
			? [{ label: m.admin_collection_delete(), icon: Trash2, tone: 'critical', onSelect: deleteCollection }]
			: []
	);
</script>

<svelte:head>
	<title>{headTitle} — {adminBrand()}</title>
</svelte:head>

{#snippet localeFields(code: string)}
	{#if code === 'en'}
		<Stack>
			<FormField
				label={m.shop_admin_collection_title()}
				help={m.shop_admin_title_en_help()}
				id="title_en"
				required
			>
				{#snippet control(a)}
					<TextInput
						id={a.id}
						aria-describedby={a.describedBy}
						name="title_en"
						required
						maxlength={200}
						bind:value={titleEn}
						disabled={saving}
					/>
				{/snippet}
			</FormField>
			<FormField label={m.shop_admin_description()} id="description_en">
				{#snippet control(a)}
					<Textarea id={a.id} name="description_en" rows={5} bind:value={descEn} disabled={saving} />
				{/snippet}
			</FormField>
		</Stack>
	{:else}
		<Stack>
			<FormField label={m.shop_admin_collection_title()} id="title_th">
				{#snippet control(a)}
					<TextInput
						id={a.id}
						name="title_th"
						lang="th"
						maxlength={200}
						bind:value={titleTh}
						disabled={saving}
					/>
				{/snippet}
			</FormField>
			<FormField label={m.shop_admin_description()} id="description_th">
				{#snippet control(a)}
					<Textarea
						id={a.id}
						name="description_th"
						lang="th"
						rows={5}
						bind:value={descTh}
						disabled={saving}
					/>
				{/snippet}
			</FormField>
		</Stack>
	{/if}
{/snippet}

{#snippet seoFields(code: string)}
	{#if code === 'en'}
		<SeoPanel
			locale="en"
			bind:title={seoTitleEn}
			bind:description={seoDescEn}
			fallbackTitle={titleEn}
			fallbackDescriptionMarkdown={descEn}
			url={`${data.seoContext.origin}/en/collections/${slug || collection.slug}`}
			siteName={data.seoContext.siteName}
			titleTemplate={data.seoContext.titleTemplate}
			disabled={saving}
		/>
	{:else}
		<SeoPanel
			locale="th"
			bind:title={seoTitleTh}
			bind:description={seoDescTh}
			fallbackTitle={titleTh || titleEn}
			fallbackDescriptionMarkdown={titleTh ? descTh : descEn}
			url={`${data.seoContext.origin}/th/collections/${slug || collection.slug}`}
			siteName={data.seoContext.siteName}
			titleTemplate={data.seoContext.titleTemplate}
			disabled={saving || !titleTh}
		/>
		{#if !titleTh}
			<p class="type-help ink-subdued">{m.shop_seo_th_needs_title()}</p>
		{/if}
	{/if}
{/snippet}

<Page
	title={headTitle}
	description="/collections/{collection.slug}"
	width="default"
	backHref={resolve('/(admin)/admin/shop/collections')}
	backLabel={m.shop_admin_collections()}
	{moreActions}
>
	{#snippet titleMeta()}
		<Badge domain="product" status={collection.status} />
	{/snippet}

	<Stack gap="section">
		{#if form?.error}
			<Banner tone="critical">{form.error}</Banner>
		{:else if form?.success}
			<Banner tone="success">{form.message}</Banner>
		{/if}

		<form
			id="collection-save-form"
			method="POST"
			action="?/save"
			use:enhance={() => {
				saving = true;
				dirty.beginSave();
				return async ({ update, result }) => {
					await update({ reset: false });
					saving = false;
					if (result.type === 'success') {
						dirty.commit(snapshot());
					} else {
						dirty.abortSave();
					}
				};
			}}
		>
			<ResourceLayout>
				{#snippet priority()}
					<Card title={m.cms_filter_status()}>
						<FormField label={m.cms_filter_status()} id="status" labelHidden>
							{#snippet control(a)}
								<Select id={a.id} name="status" bind:value={status} disabled={saving}>
									<option value="draft">{m.status_draft()}</option>
									<option value="active">{m.shop_admin_status_active()}</option>
									<option value="archived">{m.status_archived()}</option>
								</Select>
							{/snippet}
						</FormField>
					</Card>
				{/snippet}

				{#snippet main()}
					<Card title={m.shop_prod_title_description()}>
						<LocaleTabs locales={localeStates} bind:active={activeLocale} panel={localeFields} />
					</Card>

					<!--
						Membership: one list with Remove, plus the picker. The hidden
						inputs are what submits, so a member outside the picker's
						loaded page is never silently dropped.
					-->
					<Card title="{m.shop_admin_col_products()} ({memberIds.length})" flush>
						{#snippet action()}
							{#if data.allProducts.length > 0}
								<Button
									type="button"
									variant="ghost"
									size="sm"
									disabled={saving}
									onclick={() => (pickerOpen = true)}
								>
									<Plus aria-hidden="true" />
									{m.admin_collection_add_products()}
								</Button>
							{/if}
						{/snippet}
						{#each memberIds as id (id)}
							<input type="hidden" name="productIds" value={id} />
						{/each}
						{#if memberIds.length === 0}
							<p class="type-help ink-subdued px-[var(--admin-space-card)] pb-[var(--admin-space-card)]">
								{data.allProducts.length > 0
									? m.admin_collection_members_empty()
									: m.shop_admin_no_products_for_collection()}
							</p>
						{:else}
							<List label={m.admin_collection_members()}>
								{#each memberIds as id (id)}
									{@const info = productInfo.get(id)}
									<li
										class="flex min-h-[var(--admin-row-h)] items-center gap-2 px-[var(--admin-space-card)] py-1"
									>
										<a
											href={resolve('/(admin)/admin/shop/products/[id]', { id })}
											class="type-label flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9"
										>
											<span class="truncate">{info?.title ?? id}</span>
											{#if info && info.status !== 'active'}
												<Badge domain="product" status={info.status} />
											{/if}
										</a>
										<Button
											type="button"
											variant="ghost"
											size="sm"
											disabled={saving}
											aria-label={m.admin_reg_remove_item({ name: info?.title ?? id })}
											onclick={() => removeMember(id)}
										>
											{m.admin_reg_remove()}
										</Button>
									</li>
								{/each}
							</List>
						{/if}
					</Card>

					<!-- Search engine listing (0051), per locale with a preview. -->
					<Card title={m.shop_seo_section()} description={m.shop_seo_section_help()}>
						<LocaleTabs locales={localeStates} bind:active={activeLocale} panel={seoFields} />
					</Card>
				{/snippet}

				{#snippet aside()}
					<Card>
						<FormField label={m.shop_admin_slug()} help={m.admin_slug_shared_ascii()} id="slug">
							{#snippet control(a)}
								<TextInput
									id={a.id}
									aria-describedby={a.describedBy}
									name="slug"
									bind:value={slug}
									class="font-mono"
									disabled={saving}
								/>
							{/snippet}
						</FormField>
					</Card>
				{/snippet}
			</ResourceLayout>
		</form>
	</Stack>

	<!-- Sits outside the form, so the submit button targets it by id
	     (the ⌘S hook lives on that button). -->
	<SaveBar dirty={dirty.dirty} {saving} onDiscard={discard} formId="collection-save-form" />
</Page>

<form
	bind:this={deleteForm}
	method="POST"
	action="?/delete"
	class="hidden"
	use:enhance={() => {
		return async ({ result, update }) => {
			await update();
			if (result.type !== 'redirect') dirty.abortSave();
		};
	}}
></form>

<ResourcePicker
	bind:open={pickerOpen}
	title={m.admin_collection_add_products()}
	items={data.allProducts.map((p) => ({ id: p.id, title: p.title }))}
	selected={memberIds}
	confirmLabel={m.shop_prod_done()}
	onConfirm={pickMembers}
/>
