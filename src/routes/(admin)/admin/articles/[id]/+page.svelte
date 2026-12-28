<script lang="ts">
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { localizedTitle } from '$lib/i18n/localized-title';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import ArticleForm from '../ArticleForm.svelte';
	import Sparkline from '$lib/components/analytics/Sparkline.svelte';
	import RelatedProductsEditor from '$lib/components/admin/RelatedProductsEditor.svelte';
	import { refsSnapshot } from '$lib/components/admin/related-products';
	import { Page, Card, StatusBadge, confirmAction, toast, type MenuAction } from '$lib/components/admin';
	import { BarChart3, History, Trash2 } from '@lucide/svelte';
	import type { ArticleRecord, CategoryRecord, TagRecord } from '$lib/server/content/types';

	type RefKind = 'featured' | 'mentioned' | 'promoted';

	let {
		data,
		form,
	}: {
		data: {
			article: ArticleRecord;
			categories: CategoryRecord[];
			tags: TagRecord[];
			sparkline: Array<{ date: string; count: number }>;
			totalViews: number;
			productRefs: Array<{
				productId: string;
				refKind: RefKind;
				productTitle: string | null;
				productSlug: string | null;
			}>;
			productChoices: Array<{ id: string; title: string; slug: string }>;
		};
		form: { ok?: boolean; error?: string; status?: ArticleRecord['status'] } | null;
	} = $props();

	const FORM_ID = 'article-form';

	const status = $derived(form?.status ?? data.article.status);
	const isPublished = $derived(status === 'published');
	// "Scheduled" is published with a future publish date: say so in the
	// header badge rather than "Published" for something not yet live.
	const badgeStatus = $derived(
		isPublished &&
			data.article.publishedAt &&
			new Date(data.article.publishedAt).getTime() > Date.now()
			? 'scheduled'
			: status
	);
	const title = $derived(
		localizedTitle(data.article.localizations, getLocale(), data.article.slug)
	);

	let saving = $state(false);
	/**
	 * Related products' state, folded into the form's dirty tracking.
	 * Seeded with the saved refs so the form starts clean; the card then
	 * keeps it current through bind:snapshot.
	 */
	// svelte-ignore state_referenced_locally
	let refsSnap = $state(refsSnapshot(data.productRefs));
	const showRelated = $derived(data.productChoices.length > 0 || data.productRefs.length > 0);
	let toggleForm = $state<HTMLFormElement | null>(null);
	let deleteForm = $state<HTMLFormElement | null>(null);

	async function deleteArticle() {
		const ok = await confirmAction({
			title: m.admin_delete_named_confirm({ name: title }),
			body: m.cms_delete_confirm(),
			confirmLabel: m.cms_delete(),
			tone: 'critical',
		});
		if (ok) deleteForm?.requestSubmit();
	}

	const secondaryActions = $derived<MenuAction[]>([
		...(isPublished
			? [
					{
						label: m.admin_view_on_site(),
						href: resolve('/(www)/[locale]/blog/[slug]', { locale: 'en', slug: data.article.slug }),
						external: true,
					},
				]
			: []),
		{
			label: m.cms_history_link(),
			href: resolve('/(admin)/admin/articles/[id]/history', { id: data.article.id }),
			icon: History,
		},
	]);

	const moreActions = $derived<MenuAction[]>([
		{
			label: m.shop_admin_analytics(),
			href: resolve('/(admin)/admin/articles/[id]/analytics', { id: data.article.id }),
			icon: BarChart3,
		},
		{
			label: isPublished ? m.cms_unpublish() : m.cms_publish(),
			onSelect: () => toggleForm?.requestSubmit(),
		},
		{ label: m.cms_delete(), onSelect: deleteArticle, icon: Trash2, tone: 'critical' },
	]);
</script>

<svelte:head>
	<title>{m.cms_edit_article()} — {adminBrand()}</title>
</svelte:head>

<!--
	Publish / unpublish and delete post to their own actions. The forms
	live outside the editor's <form> (forms cannot nest) and are
	submitted from the header's More actions menu.
-->
<form
	bind:this={toggleForm}
	method="POST"
	action="?/togglePublish"
	class="hidden"
	use:enhance={() =>
		async ({ result, update }) => {
			await update();
			if (result.type === 'success') {
				toast.success(isPublished ? m.admin_toast_published() : m.admin_toast_unpublished());
			}
		}}
></form>
<form bind:this={deleteForm} method="POST" action="?/delete" class="hidden" use:enhance></form>

<Page
	width="default"
	{title}
	backHref={resolve('/(admin)/admin/articles')}
	backLabel={m.cms_articles()}
	primaryAction={{
		label: m.admin_save(),
		form: FORM_ID,
		loading: saving,
		loadingLabel: m.admin_saving(),
	}}
	{secondaryActions}
	{moreActions}
>
	{#snippet titleMeta()}
		<StatusBadge domain="content" status={badgeStatus} />
	{/snippet}

	<ArticleForm
		id={FORM_ID}
		bind:saving
		existing={data.article}
		formState={form}
		action="?/save"
		submitLabel={m.admin_save()}
		categories={data.categories}
		tags={data.tags}
		extraSnapshot={refsSnap}
	>
		{#snippet mainExtra()}
			{#if showRelated}
				<RelatedProductsEditor
					bind:snapshot={refsSnap}
					currentRefs={data.productRefs.map((r) => ({
						productId: r.productId,
						refKind: r.refKind,
					}))}
					productChoices={data.productChoices}
					knownProducts={data.productRefs
						.filter((r) => r.productTitle)
						.map((r) => ({
							id: r.productId,
							title: r.productTitle ?? '',
							slug: r.productSlug ?? '',
						}))}
				/>
			{/if}
		{/snippet}
		{#snippet asideExtra()}
			{#if data.sparkline.length > 0 && data.totalViews > 0}
				<Card title={m.admin_article_insights()}>
					<div class="flex items-end justify-between gap-4">
						<div>
							<div class="type-help ink-subdued">{m.cms_article_views_30d()}</div>
							<div class="type-display mt-0.5">{data.totalViews}</div>
						</div>
						<div class="text-primary">
							<Sparkline points={data.sparkline} />
						</div>
					</div>
				</Card>
			{/if}
		{/snippet}
	</ArticleForm>

</Page>
