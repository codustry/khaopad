<script lang="ts">
	import LoadState from '$lib/components/admin/LoadState.svelte';
	import { resolve } from '$app/paths';
	import { Button } from '$lib/components/admin/kit';
	import { enhance } from '$app/forms';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { Badge } from '$lib/components/ui';
	import { confirmSubmit, Page, StatusBadge } from '$lib/components/admin';
	import { maskEmail } from '$lib/comments/mask';
	import type { CommentRecord, CommentStatus } from '$lib/server/content/types';

	let {
		data,
		form,
	}: {
		data: {
			items: CommentRecord[];
			articleById: Record<string, { slug: string; title: string }>;
			status: CommentStatus;
			page: number;
			hasPrev: boolean;
			hasNext: boolean;
			pendingCount: number;
			counts: Record<CommentStatus, number>;
		};
		form: { ok?: boolean; error?: string } | null;
	} = $props();

	const tabs: Array<{ key: CommentStatus; label: string }> = [
		{ key: 'pending', label: m.cms_comments_status_pending() },
		{ key: 'approved', label: m.cms_comments_status_approved() },
		{ key: 'spam', label: m.cms_comments_status_spam() },
		{ key: 'archived', label: m.cms_comments_status_archived() },
	];

	function fmt(iso: string): string {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		return d.toLocaleString();
	}

	// Localized labels for the "Mark {status}" action buttons.
	const statusLabel: Record<string, () => string> = {
		approved: m.cms_comments_status_approved,
		spam: m.cms_comments_status_spam,
		archived: m.cms_comments_status_archived,
	};

</script>

<svelte:head>
	<title>{m.cms_comments()} — {adminBrand()}</title>
</svelte:head>

{#snippet pendingMeta()}
	{#if data.pendingCount > 0}
		<Badge variant="default">
			{m.cms_comments_pending_count({ count: String(data.pendingCount) })}
		</Badge>
	{/if}
{/snippet}

<Page
	width="wide"
	title={m.cms_comments()}
	description={m.cms_comments_help()}
	titleMeta={pendingMeta}
>

	<div class="space-y-[var(--admin-space-section)]">
		{#if form?.error}
			<div role="alert" class="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
				{form.error}
			</div>
		{/if}

		<!-- Status tabs: the same one-line, sideways-scrolling tabs with
		     counts as the IndexTable views on Articles. -->
		<nav
			aria-label={m.admin_index_views()}
			class="flex min-w-0 gap-1 overflow-x-auto border-b border-border"
		>
			{#each tabs as t (t.key)}
				{@const current = data.status === t.key}
				<a
					href={resolve(`/(admin)/admin/comments?status=${t.key}`)}
					aria-current={current ? 'page' : undefined}
					class="type-body type-medium -mb-px inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-10 {current
						? 'border-foreground text-foreground'
						: 'border-transparent text-muted-foreground hover:text-foreground'}"
				>
					{t.label}
					<span
						class="type-caption rounded-full px-1.5 tabular-nums {current
							? 'bg-foreground/10'
							: 'bg-muted'}">{data.counts[t.key]}</span
					>
				</a>
			{/each}
		</nav>

		{#if data.items.length === 0}
			<LoadState
				count={0}
				emptyTitle={m.cms_comments_empty()}
				emptyDescription={data.status === 'pending'
					? m.cms_comments_empty_pending()
					: m.cms_comments_empty_body()}
			/>
		{:else}
			<div class="space-y-2">
				{#each data.items as c (c.id)}
					{@const article = data.articleById[c.articleId]}
					<div class="rounded-md border border-border">
						<div class="flex items-center gap-3 rounded-t-md bg-muted/20 px-4 py-2.5">
							<StatusBadge domain="moderation" status={c.status} />
							<span class="text-xs tabular-nums text-muted-foreground">
								{fmt(c.submittedAt)}
							</span>
							<span class="min-w-0 flex-1 truncate text-sm">
								<span class="font-medium">{c.authorName}</span>
								<span class="text-muted-foreground"> · {maskEmail(c.authorEmail)}</span>
							</span>
							{#if article}
								<a
									href={resolve('/(admin)/admin/articles/[id]', { id: c.articleId })}
									class="max-w-[180px] truncate text-xs text-muted-foreground hover:text-foreground"
									title={article.title}
								>
									→ {article.title}
								</a>
							{/if}
						</div>
						<div class="space-y-3 p-4">
							<p class="whitespace-pre-wrap text-sm">{c.body}</p>
							<div class="flex flex-wrap items-center gap-2 border-t border-border pt-2">
								{#each ['approved', 'spam', 'archived'] as next (next)}
									{#if c.status !== next}
										<form method="POST" action="?/setStatus" use:enhance>
											<input type="hidden" name="id" value={c.id} />
											<input type="hidden" name="status" value={next} />
											<Button type="submit" variant="outline" size="sm">
												{m.cms_comments_mark_as({ status: statusLabel[next]() })}
											</Button>
										</form>
									{/if}
								{/each}
								<Button
									href={`mailto:${c.authorEmail}?subject=${encodeURIComponent(m.cms_comments_reply_subject())}`}
									variant="outline"
									size="sm"
									class="ml-auto"
								>
									{m.cms_comments_reply_email()}
								</Button>
								<form
									method="POST"
									action="?/delete"
									use:enhance={confirmSubmit({ title: m.admin_delete_comment_confirm(), body: m.admin_delete_cannot_undo(), confirmLabel: m.cms_delete(), tone: 'critical' })}
								>
									<input type="hidden" name="id" value={c.id} />
									<Button type="submit" variant="destructive" size="sm">
										{m.cms_delete()}
									</Button>
								</form>
							</div>
						</div>
					</div>
				{/each}
			</div>

			{#if data.hasPrev || data.hasNext}
				<div class="flex items-center justify-between pt-2">
					{#if data.hasPrev}
						<Button
							href={resolve(`/(admin)/admin/comments?status=${data.status}&page=${data.page - 1}`)}
							variant="outline"
							size="sm"
						>
							← {m.cms_audit_prev()}
						</Button>
					{:else}
						<span></span>
					{/if}
					{#if data.hasNext}
						<Button
							href={resolve(`/(admin)/admin/comments?status=${data.status}&page=${data.page + 1}`)}
							variant="outline"
							size="sm"
						>
							{m.cms_audit_next()} →
						</Button>
					{/if}
				</div>
			{/if}
		{/if}
	</div>
</Page>
