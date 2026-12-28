<script lang="ts">
	import { resolve } from '$app/paths';
	import { Button } from '$lib/components/admin/kit';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { Avatar, Badge } from '$lib/components/ui';
	import { UserX } from '@lucide/svelte';
	import { Page, Card, DataTable, EmptyState, type Column } from '$lib/components/admin';
	import { getLocale } from '$lib/paraglide/runtime';
	import { formatDateTime } from '$lib/i18n/format';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Version = PageData['versions'][number];

	// ArticleRecord carries no top-level title; the crumb label comes from the
	// English localization, falling back to the slug.
	const articleTitle = $derived(data.article.localizations.en?.title ?? data.article.slug);

	const versionHref = (v: Version) =>
		resolve('/(admin)/admin/articles/[id]/history/[versionId]', {
			id: data.article.id,
			versionId: v.id,
		});

	const columns: Column<Version>[] = [
		{ key: 'version', header: m.cms_history_col_version(), cell: versionCell },
		{ key: 'title', header: m.col_title(), cell: titleCell },
		{ key: 'date', header: m.cms_history_col_saved(), cell: dateCell, priority: 2 },
		{ key: 'actor', header: m.cms_history_col_author(), cell: actorCell, priority: 2 },
		{ key: 'actions', header: m.col_actions(), align: 'right', cell: actionsCell },
	];
</script>

{#snippet versionCell(v: Version)}
	<div class="flex flex-wrap items-center gap-1.5">
		<Badge variant="secondary">v{v.version}</Badge>
		<Badge variant="outline">{v.locale.toUpperCase()}</Badge>
	</div>
{/snippet}

{#snippet titleCell(v: Version)}
	<span class="block truncate font-medium text-foreground">{v.title}</span>
{/snippet}

{#snippet dateCell(v: Version)}
	<span class="ink-subdued whitespace-nowrap">{formatDateTime(v.createdAt, getLocale())}</span>
{/snippet}

{#snippet actorCell(v: Version)}
	<span class="flex items-center gap-2">
		{#if v.actor?.name}
			<Avatar name={v.actor.name} size="sm" />
			<span class="truncate">{v.actor.name}</span>
		{:else}
			<!-- A deleted account: a neutral icon, not a "?" avatar. -->
			<span
				class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
				aria-hidden="true"
			>
				<UserX class="h-3.5 w-3.5" />
			</span>
			<span class="ink-subdued truncate">{m.cms_history_unknown_actor()}</span>
		{/if}
	</span>
{/snippet}

{#snippet actionsCell(v: Version)}
	<Button
		variant="ghost"
		size="sm"
		href={versionHref(v)}
	>
		{m.cms_history_view()}
	</Button>
{/snippet}

<svelte:head>
	<title>{m.cms_history_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	width="default"
	title={m.cms_history_title()}
	description={m.cms_history_help()}
	breadcrumbs={[
		{ label: m.cms_articles(), href: resolve('/(admin)/admin/articles') },
		{
			label: articleTitle,
			href: resolve('/(admin)/admin/articles/[id]', { id: data.article.id }),
		},
		{ label: m.cms_history_title() },
	]}
>

	<Card flush>
		<DataTable
			bare
			{columns}
			rows={data.versions}
			getKey={(v) => v.id}
			rowHref={versionHref}
			caption={m.cms_history_title()}
		>
			{#snippet empty()}
				<EmptyState size="sm" title={m.cms_history_empty_title()} description={m.cms_history_empty()} />
			{/snippet}
		</DataTable>
	</Card>
</Page>
