<script lang="ts">
	/**
	 * LoadState (5.2, Tonbab's `LoadState`): the one loading / empty /
	 * error treatment for admin lists. IndexTable renders it, and list
	 * screens that are not an IndexTable wrap their list in it, so every
	 * list says "loading", "nothing yet", "no matches" and "could not
	 * load" the same way.
	 *
	 * - loading (nothing on screen yet): skeleton rows, announced.
	 * - error: what failed and a Retry button (re-runs the page's load
	 *   unless `onRetry` is given). Never shown as "nothing yet".
	 * - filtered: "no matches" with a clear-filters link.
	 * - empty: the page's EmptyState (`empty` snippet), or `emptyTitle`.
	 * - otherwise the list (`children`).
	 *
	 * `inset` is for use inside a Card or the IndexTable card: no frame of
	 * its own and a top divider, so it sits flush under a toolbar.
	 */
	import { invalidateAll } from '$app/navigation';
	import { RefreshCw, TriangleAlert } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages';
	import { cn } from '$lib/utils';
	import type { Snippet } from 'svelte';
	import Button from './kit/Button.svelte';
	import EmptyState from './EmptyState.svelte';
	import SkeletonRows from './SkeletonRows.svelte';
	import { errorMessage, loadStatus } from './load-state';

	let {
		count,
		loading = false,
		error = null,
		filtered = false,
		clearHref,
		onRetry,
		empty,
		emptyTitle,
		emptyDescription,
		skeletonRows = 5,
		skeletonColumns = 4,
		inset = false,
		class: className = '',
		children
	}: {
		/** Rows available to show. */
		count: number;
		/** Data is still arriving (client-side fetch). */
		loading?: boolean;
		/** Truthy when the load failed; a string or Error names the cause. */
		error?: unknown;
		/** A search, filter or non-All view is active. */
		filtered?: boolean;
		/** Where "Clear filters" goes (a query-only href on this route). */
		clearHref?: string;
		/** Retry handler; defaults to re-running the page's load. */
		onRetry?: () => void | Promise<void>;
		/** The page's own empty state (an EmptyState with its action). */
		empty?: Snippet;
		/** Or a plain title (and description) for the default EmptyState. */
		emptyTitle?: string;
		emptyDescription?: string;
		skeletonRows?: number;
		skeletonColumns?: number;
		inset?: boolean;
		class?: string;
		children?: Snippet;
	} = $props();

	const status = $derived(loadStatus({ count, loading, error, filtered }));
	let retrying = $state(false);

	async function retry() {
		retrying = true;
		try {
			await (onRetry ? onRetry() : invalidateAll());
		} finally {
			retrying = false;
		}
	}

	const box = $derived(cn(inset && 'border-t border-border', className));
</script>

{#if status === 'ready'}
	{@render children?.()}
{:else if status === 'loading'}
	<SkeletonRows class={box} rows={skeletonRows} columns={skeletonColumns} />
{:else if status === 'error'}
	<div
		role="alert"
		data-load-state="error"
		class={cn('flex flex-col items-center gap-3 px-4 py-8 text-center', box)}
	>
		<p class="type-body type-medium ink-critical inline-flex items-center gap-2">
			<TriangleAlert class="h-4 w-4 shrink-0" aria-hidden="true" />
			{m.admin_load_failed()}
		</p>
		{#if errorMessage(error)}
			<p class="type-help ink-subdued max-w-[48ch] break-words">{errorMessage(error)}</p>
		{/if}
		<Button variant="outline" size="sm" onclick={retry} disabled={retrying}>
			<RefreshCw class={cn(retrying && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
			{m.admin_load_retry()}
		</Button>
	</div>
{:else if status === 'filtered'}
	<div data-load-state="filtered" class={cn('px-4 py-10 text-center', box)}>
		<p class="type-body text-muted-foreground">{m.admin_no_results()}</p>
		{#if clearHref}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- relative query-only href on the current route -->
			<a
				href={clearHref}
				class="type-body type-medium mt-2 inline-flex min-h-11 items-center px-2 underline underline-offset-4 md:min-h-0"
			>
				{m.admin_clear_filters()}
			</a>
		{/if}
	</div>
{:else}
	<div data-load-state="empty" class={cn(inset && 'px-4 py-10 text-center', box)}>
		{#if empty}
			{@render empty()}
		{:else if emptyTitle}
			<EmptyState size={inset ? 'sm' : 'md'} title={emptyTitle} description={emptyDescription} />
		{:else}
			<p class="type-body px-4 py-4 text-center text-muted-foreground">{m.admin_no_results()}</p>
		{/if}
	</div>
{/if}
