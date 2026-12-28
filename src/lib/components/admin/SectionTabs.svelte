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
	 * One row at every width: it scrolls sideways (no scrollbar), bleeds to
	 * the screen edge on phones, every tab is at least 44px tall on touch,
	 * and the current tab is scrolled into view. It never wraps: a second
	 * line of tabs (Settings in the 672px column) read as two menus. Where
	 * more tabs lie off an edge, that edge fades, so a cut-off tab reads as
	 * "scroll for more" rather than as a broken label.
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
	let fadeStart = $state(false);
	let fadeEnd = $state(false);

	function updateFade() {
		if (!bar) return;
		fadeStart = bar.scrollLeft > 2;
		fadeEnd = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 2;
	}

	$effect(() => {
		void match?.current.href;
		tick().then(() => {
			bar
				?.querySelector('[aria-current="page"]')
				?.scrollIntoView({ inline: 'center', block: 'nearest' });
			updateFade();
		});
	});

	$effect(() => {
		if (!bar) return;
		const ro = new ResizeObserver(updateFade);
		ro.observe(bar);
		return () => ro.disconnect();
	});
</script>

{#if match}
	<nav
		bind:this={bar}
		onscroll={updateFade}
		data-fade-start={fadeStart || undefined}
		data-fade-end={fadeEnd || undefined}
		aria-label={match.section.label()}
		data-section-tabs={match.section.id}
		class="section-tabs -mx-[var(--admin-page-gutter)] mb-[var(--admin-space-section)] flex gap-1 overflow-x-auto border-b border-border px-[var(--admin-page-gutter)] md:mx-0 md:px-0 print:hidden {match.section.phoneOnly ? 'lg:hidden' : ''}"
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
		--fade-start: 0px;
		--fade-end: 0px;
		mask-image: linear-gradient(
			to right,
			transparent 0,
			#000 var(--fade-start),
			#000 calc(100% - var(--fade-end)),
			transparent 100%
		);
	}
	.section-tabs[data-fade-start] {
		--fade-start: 2rem;
	}
	.section-tabs[data-fade-end] {
		--fade-end: 2rem;
	}
	.section-tabs::-webkit-scrollbar {
		display: none;
	}
</style>
