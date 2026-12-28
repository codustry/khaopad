<script lang="ts">
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { Page, Card, Banner, confirmSubmit } from '$lib/components/admin';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDateTime } from '$lib/i18n/format';
	import type { PageData } from './$types';

	let {
		data,
		form,
	}: { data: PageData; form: { ok?: boolean; error?: string } | null } = $props();

	// ArticleRecord carries no top-level title; the crumb label comes from the
	// English localization, falling back to the slug.
	const articleTitle = $derived(data.article.localizations.en?.title ?? data.article.slug);

	// The title card names the version's own locale: a version is one
	// locale's snapshot, so "Title (English) / Title (Thai)" was wrong.
	const titleLabel = $derived(data.version.locale === 'th' ? m.cms_title_th() : m.cms_title_en());

	const titleChanged = $derived(data.diff.title.before !== data.diff.title.after);
	const excerptChanged = $derived(data.diff.excerpt.before !== data.diff.excerpt.after);
	const bodyChanged = $derived(data.diff.body.some((op) => op.kind !== 'equal'));
	const hasAnyChange = $derived(titleChanged || excerptChanged || bodyChanged);
</script>

<svelte:head>
	<title>v{data.version.version} {data.version.locale.toUpperCase()} — {adminBrand()}</title>
</svelte:head>

<form
	id="restore-version-form"
	method="POST"
	action="?/restore"
	class="hidden"
	use:enhance={confirmSubmit({
		title: m.cms_history_restore(),
		body: m.cms_history_restore_confirm(),
		confirmLabel: m.cms_history_restore(),
	})}
></form>

<Page
	width="default"
	primaryAction={{ label: m.cms_history_restore(), form: 'restore-version-form' }}
	title="v{data.version.version} · {data.version.locale.toUpperCase()}"
	description={formatDateTime(data.version.createdAt, getLocale())}
	breadcrumbs={[
		{ label: m.cms_articles(), href: resolve('/(admin)/admin/articles') },
		{
			label: articleTitle,
			href: resolve('/(admin)/admin/articles/[id]', { id: data.article.id }),
		},
		{
			label: m.cms_history_title(),
			href: resolve('/(admin)/admin/articles/[id]/history', { id: data.article.id }),
		},
		{ label: `v${data.version.version}` },
	]}
>

	<div class="space-y-[var(--admin-space-section)]">
		{#if form?.error}
			<div role="alert">
				<Banner tone="critical">{form.error}</Banner>
			</div>
		{/if}

		{#if !hasAnyChange}
			<Card>
				<p class="type-body ink-subdued">{m.cms_history_no_diff()}</p>
			</Card>
		{:else}
			{#if titleChanged}
				<Card title={titleLabel}>
					<div class="type-body space-y-2">
						<div class="rounded bg-red-100 px-3 py-1.5 text-red-800 line-through dark:bg-red-500/15 dark:text-red-300">
							{data.diff.title.before}
						</div>
						<div class="rounded bg-green-100 px-3 py-1.5 text-green-800 dark:bg-green-500/15 dark:text-green-300">
							{data.diff.title.after}
						</div>
					</div>
				</Card>
			{/if}

			{#if excerptChanged}
				<Card title={m.cms_excerpt()}>
					<div class="type-body space-y-2">
						<div class="rounded bg-red-100 px-3 py-1.5 text-red-800 line-through dark:bg-red-500/15 dark:text-red-300">
							{data.diff.excerpt.before || '—'}
						</div>
						<div class="rounded bg-green-100 px-3 py-1.5 text-green-800 dark:bg-green-500/15 dark:text-green-300">
							{data.diff.excerpt.after || '—'}
						</div>
					</div>
				</Card>
			{/if}

			{#if bodyChanged}
				<Card title={m.cms_body()} flush>
					<pre class="type-help overflow-x-auto p-[var(--admin-space-card)] font-mono"><code>{#each data.diff.body as op, i (i)}{#if op.kind === 'equal'}<span class="text-muted-foreground">  {op.line}</span>
{:else if op.kind === 'del'}<span class="bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300">- {op.line}</span>
{:else}<span class="bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300">+ {op.line}</span>
{/if}{/each}</code></pre>
				</Card>
			{/if}
		{/if}
	</div>
</Page>
