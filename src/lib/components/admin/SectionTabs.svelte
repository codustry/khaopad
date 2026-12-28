<script lang="ts">
	/**
	 * Section tabs (5.2, Tonbab's `SectionTabs`): the sibling screens of
	 * an area (Shop, Settings) as a row of links under the page header.
	 *
	 * Rendered by `Page` on every admin page; it shows itself only when
	 * the current path is exactly one of an area's tabs (resolved by the
	 * admin layout, see section-tabs.ts), so no page has to include it.
	 * Each tab is a plain link to its own route: nothing about the pages
	 * changes.
	 *
	 * Phone friendly: the row scrolls sideways (no wrapping, no scrollbar)
	 * and bleeds to the screen edge, every tab is at least 44px tall on
	 * touch, and the current tab is scrolled into view. From md (a mouse
	 * cannot swipe) the row wraps instead, so no tab is ever cut off.
	 *
	 * Sits below the header, not above it (Tonbab puts it above), so the
	 * page title stays at the same height on every admin screen (the
	 * layout guard's "one header offset").
	 */
	import { resolve } from '$app/paths';
	import { getContext, tick } from 'svelte';
	import { SECTION_TABS_CONTEXT, type SectionTabsContext } from './section-tabs';

	// Resolved by the admin layout (see SECTION_TABS_CONTEXT); absent
	// outside it, e.g. in a component test, where no row renders.
	const ctx = getContext<SectionTabsContext | undefined>(SECTION_TABS_CONTEXT);
	const match = $derived(ctx?.current ?? null);

	let bar = $state<HTMLElement | null>(null);
	$effect(() => {
		void match?.current.href;
		tick().then(() =>
			bar
				?.querySelector('[aria-current="page"]')
				?.scrollIntoView({ inline: 'center', block: 'nearest' })
		);
	});
</script>

{#if match}
	<nav
		bind:this={bar}
		aria-label={match.section.label()}
		data-section-tabs={match.section.id}
		class="section-tabs -mx-[var(--admin-page-gutter)] mb-[var(--admin-space-section)] flex gap-1 overflow-x-auto border-b border-border px-[var(--admin-page-gutter)] md:mx-0 md:flex-wrap md:gap-x-1 md:gap-y-0 md:px-0 print:hidden {match.section.phoneOnly ? 'lg:hidden' : ''}"
	>
		{#each match.section.tabs as tab (tab.href)}
			{@const current = tab === match.current}
			<a
				href={resolve(tab.href)}
				aria-current={current ? 'page' : undefined}
				class="type-body -mb-px flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:pointer-fine:min-h-9 {current
					? 'border-foreground text-foreground'
					: 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'}"
			>
				{tab.label()}
			</a>
		{/each}
	</nav>
{/if}

<style>
	.section-tabs {
		scrollbar-width: none;
	}
	.section-tabs::-webkit-scrollbar {
		display: none;
	}
</style>
