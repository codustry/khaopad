<script lang="ts">
	import { resolve } from '$app/paths';
	import { formatDateTime } from '$lib/i18n/format';
	import { getLocale } from '$lib/paraglide/runtime';
	import LoadState from '$lib/components/admin/LoadState.svelte';
	import * as m from '$lib/paraglide/messages';
	import { Button } from '$lib/components/admin/kit';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { Avatar, Badge, Card } from '$lib/components/ui';
	import { Page } from '$lib/components/admin';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	// The shared admin formatter: Gregorian year, admin time zone.
	const formatTimestamp = (iso: string): string => formatDateTime(iso, getLocale());

	function actionVariant(action: string) {
		if (action.endsWith('.delete') || action.endsWith('.revoke')) return 'destructive';
		if (action.endsWith('.create') || action.endsWith('.accept')) return 'default';
		return 'secondary';
	}
</script>

<svelte:head>
	<title>{m.cms_audit_log()} — {adminBrand()}</title>
</svelte:head>

<Page width="wide" title={m.cms_audit_log()} description={m.cms_audit_help()} backHref={resolve('/(admin)/admin/settings')} backLabel={m.cms_settings()}>

	{#if data.items.length === 0}
		<LoadState count={0} emptyTitle={m.cms_audit_empty()} emptyDescription={m.cms_audit_empty_body()} />
	{:else}
		<Card class="overflow-hidden p-0">
			<ul class="divide-y divide-border">
				{#each data.items as row (row.id)}
					<li class="flex flex-wrap items-start gap-4 p-4 sm:flex-nowrap">
						<Avatar name={row.actorName ?? '?'} size="sm" />

						<div class="min-w-0 flex-1">
							<div class="flex flex-wrap items-center gap-2">
								<Badge variant={actionVariant(row.action)}>{row.action}</Badge>
								<span class="text-xs text-muted-foreground">
									{formatTimestamp(row.createdAt)}
								</span>
							</div>
							<div class="mt-1 text-sm">
								<span class="font-medium text-foreground">
									{row.actorName ?? m.cms_audit_unknown_actor()}
								</span>
								{#if row.actorEmail}
									<span class="text-muted-foreground"> · {row.actorEmail}</span>
								{/if}
							</div>
							<div class="mt-0.5 text-xs text-muted-foreground">
								{row.entityType} · {row.entityId}
							</div>
							{#if row.metadata && typeof row.metadata === 'object' && Object.keys(row.metadata).length > 0}
								<pre
									class="mt-2 overflow-x-auto rounded-md border border-border bg-muted/40 px-2 py-1 text-xs font-mono text-muted-foreground">{JSON.stringify(
										row.metadata,
										null,
										2,
									)}</pre>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		</Card>

		<nav class="mt-6 flex items-center justify-between text-sm">
			<div class="text-muted-foreground">
				{m.cms_audit_page({ page: String(data.page) })}
			</div>
			<div class="flex gap-2">
				{#if data.hasPrev}
					<Button href={`?page=${data.page - 1}`} variant="outline" size="sm">
						{m.cms_audit_prev()}
					</Button>
				{/if}
				{#if data.hasNext}
					<Button href={`?page=${data.page + 1}`} variant="outline" size="sm">
						{m.cms_audit_next()}
					</Button>
				{/if}
			</div>
		</nav>
	{/if}
</Page>
