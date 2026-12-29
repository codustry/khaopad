<script lang="ts">
	import { resolve } from '$app/paths';
	import '../../../app.css';
	// Registers the admin's Paraglide strategy (KP_ADMIN_LOCALE cookie)
	// before anything below resolves a message on the client.
	import '$lib/i18n/admin-locale-client';
	import { afterNavigate, goto } from '$app/navigation';
	import * as m from '$lib/paraglide/messages';
	import { focusTrap } from '$lib/components/admin/focus-trap';
	import { page } from '$app/state';
	import { ChevronRight, ExternalLink, Menu, PanelLeft, Search, X } from '@lucide/svelte';
	import Sidebar from '$lib/components/admin/Sidebar.svelte';
	import MobileTabBar from '$lib/components/admin/MobileTabBar.svelte';
	import AdminLocaleToggle from '$lib/components/admin/AdminLocaleToggle.svelte';
	import ThemeToggle from '$lib/components/admin/ThemeToggle.svelte';
	import AccountMenu from '$lib/components/admin/AccountMenu.svelte';
	import CommandPalette from '$lib/components/admin/CommandPalette.svelte';
	import Toaster from '$lib/components/admin/Toaster.svelte';
	import ConfirmHost from '$lib/components/admin/ConfirmHost.svelte';
	import NavigationProgress from '$lib/components/admin/NavigationProgress.svelte';
	import { openCommandPalette } from '$lib/components/admin/palette-event';
	import { theme } from '$lib/components/admin/theme.svelte';
	import { buttonVariants } from '$lib/components/admin/kit/Button.svelte';
	import { isNavItemActive, listNavGroups } from '$lib/components/admin/sidebar-nav';
	import { buildSidebarTree, locateInTree } from '$lib/components/admin/sidebar-tree';
	import { siteTypeFromPlugins } from '$lib/plugins/site-type';
	import {
		SECTION_TABS_CONTEXT,
		listSections,
		sectionFor,
		type SectionTabsContext
	} from '$lib/components/admin/section-tabs';
	import { cn } from '$lib/utils';
	import { onMount, setContext } from 'svelte';
	import type { Snippet } from 'svelte';
	import type { LayoutData } from './$types';

	let {
		children,
		data,
	}: {
		children: Snippet;
		data: LayoutData;
	} = $props();

	let mobileOpen = $state(false);

	/**
	 * Desktop icon rail (5.2, Tonbab's shell): the panel button in the top
	 * bar folds the sidebar to 56px icons. Saved per browser and read on
	 * mount, so server and first client render agree (expanded).
	 */
	const COLLAPSE_KEY = 'khaopad:cms:sidebar:collapsed';
	let railCollapsed = $state(false);
	onMount(() => {
		try {
			railCollapsed = localStorage.getItem(COLLAPSE_KEY) === '1';
		} catch {
			// Private mode etc: expanded.
		}
	});
	function toggleRail() {
		railCollapsed = !railCollapsed;
		try {
			localStorage.setItem(COLLAPSE_KEY, railCollapsed ? '1' : '0');
		} catch {
			// ignore
		}
	}

	/**
	 * Where am I: the sidebar group and item of the current page, shown in
	 * the top bar from md (Tonbab's header crumb). The page title stays in
	 * the page header; this names the section around it, so a product
	 * editor reads "Shop / Products" above the product's own name.
	 */
	const navHere = $derived.by(() => {
		const groups = listNavGroups(data.enabledPlugins ?? []);
		const all = groups.flatMap((g) => g.items);
		// The sidebar's own tree first: "Products / Collections" on a store,
		// "Articles / Comments" on a website, as the sidebar shows them.
		const tree = buildSidebarTree(
			groups,
			siteTypeFromPlugins(data.enabledPlugins ?? []),
			data.user?.role
		);
		const spot = locateInTree(tree, page.url.pathname, all);
		if (spot) {
			return spot.child
				? { group: spot.node.label(), item: spot.child }
				: { group: null, item: { href: spot.node.href, label: spot.node.label } };
		}
		// Not in the sidebar (Settings and its hub screens): the registry group.
		for (const g of groups) {
			const item = g.items.find((it) => isNavItemActive(page.url.pathname, it, all));
			if (item) return { group: g.id === 'main' ? null : g.title(), item };
		}
		return null;
	});

	/**
	 * Section tabs (5.2): the sibling screens of Shop or Settings when the
	 * current page is one of them. `Page` renders the row from context.
	 */
	const sectionTabs = $derived(
		sectionFor(
			listSections(listNavGroups(data.enabledPlugins ?? []), data.user?.role, {
				settings: m.cms_settings,
				settingsGeneral: m.admin_section_tab_general
			}),
			page.url.pathname
		)
	);
	setContext<SectionTabsContext>(SECTION_TABS_CONTEXT, {
		get current() {
			return sectionTabs;
		}
	});

	// The drawer is a modal: close it whenever a link inside it (or
	// anything else) navigates, so it never stays open over the new page.
	afterNavigate(() => {
		mobileOpen = false;
	});

	// Picks up the stored preference and follows OS changes while mounted.
	// The pre-paint class is set by the inline script in app.html; this
	// takes over ownership after hydration.
	onMount(() => theme.init());

	// The shortcut hint follows the platform: ⌘K on Apple devices, Ctrl K
	// elsewhere. Server render shows ⌘K; corrected after hydration.
	let shortcut = $state('⌘K');
	onMount(() => {
		if (!/Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)) {
			shortcut = 'Ctrl K';
		}
	});

	async function logout() {
		try {
			await fetch('/api/auth/sign-out', { method: 'POST' });
		} catch {
			// network failure: still try to leave
		}
		goto(resolve('/(admin)/admin/login'), { invalidateAll: true });
	}

	// Re-derived per page so the sidebar sees route changes for active state.
	// data.user is null on the public-ish auth pages (login/signup).

	/**
	 * Global ⌘S / Ctrl+S (#160 C8).
	 *
	 * Mechanism: query the visible SaveBar's submit button and click it,
	 * rather than dispatching a CustomEvent each SaveBar subscribes to.
	 * Why: the SaveBar only renders while its form is dirty, so
	 * "querySelector found a [data-savebar-submit]" is already the exact
	 * "there is something to save" predicate — an event bus would make
	 * every SaveBar instance re-implement that same visibility check in
	 * a listener it must add and remove. Clicking the real button also
	 * reuses the form's own submit path (`use:enhance`, `form=` id
	 * associations, disabled-while-saving) for free.
	 *
	 * preventDefault fires unconditionally: even with nothing to save,
	 * the browser's "save this web page" dialog is never what an admin
	 * wants.
	 */
	function onGlobalKeydown(event: KeyboardEvent) {
		if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
		if (event.key.toLowerCase() !== 's') return;
		event.preventDefault();
		document.querySelector<HTMLButtonElement>('[data-savebar-submit]')?.click();
	}
</script>

<svelte:window onkeydown={onGlobalKeydown} />

<svelte:head>
	<!--
		Admin only: viewport-fit=cover lets env(safe-area-inset-*) report the
		notch and home indicator, so the tab bar and SaveBar can clear them.
		Rendered after app.html's viewport tag, so it wins on admin pages
		without changing the storefront's viewport.
	-->
	<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Thai:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap"
		rel="stylesheet"
	/>
</svelte:head>

<!--
	`data-surface="admin"` scopes the admin design tokens in app.css to this
	subtree: grey ground, white cards, the admin's own font, colour and
	radius. The storefront never renders inside it, and deployment CSS
	written for the storefront cannot reach in past it.
-->
{#if !data.user}
	<!-- Auth pages (login / signup) render full-bleed without the shell. -->
	<div data-surface="admin" class="min-h-screen">
		{@render children()}
	</div>
{:else}
	<!-- --admin-tabbar-h (phone tab bar height) is defined in app.css. -->
	<div data-surface="admin" class="min-h-screen">
		<!-- Skip link: first tab stop, jumps past the sidebar. -->
		<a
			href="#main-content"
			class="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg"
		>
			{m.skip_to_content()}
		</a>
		<div class="admin-safe-x flex min-h-screen bg-background">
			<!--
				Desktop sidebar (lg+).

				Sticky to the viewport so long pages scroll their content while
				the nav stays visible. Inside, only the group list scrolls;
				Settings and the user menu stay pinned at the bottom.
			-->
			<div class="hidden shrink-0 lg:sticky lg:top-0 lg:block lg:h-screen">
				<Sidebar
					user={data.user}
					enabledPlugins={data.enabledPlugins}
					counts={data.navCounts}
					siteName={data.siteName}
					collapsed={railCollapsed}
					onLogout={logout}
				/>
			</div>

			<!-- Mobile drawer -->
			{#if mobileOpen}
				<div
					class="fixed inset-0 z-40 bg-black/50 lg:hidden"
					onclick={() => (mobileOpen = false)}
					role="presentation"
				></div>
				<!--
					focusTrap moves focus into the drawer, keeps Tab inside it,
					closes on Escape and hands focus back to the menu button.
				-->
				<div
					id="admin-mobile-nav"
					class="fixed inset-y-0 left-0 z-50 lg:hidden"
					role="dialog"
					aria-modal="true"
					aria-label={m.admin_nav_label()}
					use:focusTrap={{ onEscape: () => (mobileOpen = false) }}
				>
					<Sidebar
						user={data.user}
						enabledPlugins={data.enabledPlugins}
						counts={data.navCounts}
						siteName={data.siteName}
						variant="drawer"
						onLogout={logout}
						onClose={() => (mobileOpen = false)}
					/>
				</div>
			{/if}

			<!-- Main column -->
			<div class="flex min-w-0 flex-1 flex-col">
				<!--
					Top bar: global, not per page (page title and actions live in
					the page header, as in the Shopify admin). Search opens the
					⌘K palette, which until now nothing on screen revealed.
				-->
				<header
					class="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur-sm supports-[backdrop-filter]:bg-background/70 sm:px-4"
					inert={mobileOpen}
				>
					<button
						type="button"
						onclick={() => (mobileOpen = !mobileOpen)}
						class="grid h-11 w-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
						aria-label={mobileOpen ? m.admin_menu_close() : m.admin_menu_open()}
						aria-expanded={mobileOpen}
						aria-controls="admin-mobile-nav"
					>
						{#if mobileOpen}
							<X class="h-4 w-4" />
						{:else}
							<Menu class="h-4 w-4" />
						{/if}
					</button>
					<!-- lg and up: fold the sidebar to its icon rail (Tonbab's panel button). -->
					<button
						type="button"
						onclick={toggleRail}
						class={cn(
							buttonVariants({ variant: 'ghost', size: 'icon' }),
							'hidden text-muted-foreground lg:inline-flex'
						)}
						aria-label={railCollapsed ? m.admin_sidebar_expand() : m.admin_sidebar_collapse()}
						aria-pressed={railCollapsed}
						title={railCollapsed ? m.admin_sidebar_expand() : m.admin_sidebar_collapse()}
					>
						<PanelLeft aria-hidden="true" />
					</button>
					<div class="hidden h-4 w-px shrink-0 bg-border lg:block" aria-hidden="true"></div>

					{#if navHere}
						<!-- md and up: the section around the page (group / item). -->
						<nav
							aria-label={m.admin_breadcrumb()}
							class="type-body hidden min-w-0 items-center gap-1.5 md:flex"
						>
							{#if navHere.group}
								<span class="ink-subdued shrink-0 whitespace-nowrap">{navHere.group}</span>
								<ChevronRight class="ink-subdued h-3.5 w-3.5 shrink-0" aria-hidden="true" />
							{/if}
							<a
								href={resolve(navHere.item.href)}
								class="truncate rounded-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								>{navHere.item.label()}</a
							>
						</nav>
					{/if}

					<!--
						Search opens the ⌘K palette. Phones: a 44px button holding a
						36px filled pill that takes the free width. md and up:
						Tonbab's compact bordered search on the right, with the
						shortcut hint.
					-->
					<button
						type="button"
						onclick={openCommandPalette}
						class="group flex h-11 min-w-0 flex-1 items-center rounded-[var(--admin-radius-control)] text-left focus-visible:outline-none md:ml-auto md:h-auto md:w-64 md:flex-none"
						aria-haspopup="dialog"
						aria-keyshortcuts="Meta+K Control+K"
					>
						<span
							class="type-body ink-subdued flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[var(--admin-radius-control)] border border-border bg-card px-3 transition-colors group-hover:border-ring/60 group-focus-visible:border-ring group-focus-visible:ring-3 group-focus-visible:ring-ring/50 md:pointer-fine:h-8 md:pointer-fine:px-2.5"
						>
							<Search class="h-4 w-4 shrink-0" aria-hidden="true" />
							<span class="min-w-0 flex-1 truncate">{m.admin_search_trigger()}</span>
							<kbd
								class="type-caption hidden shrink-0 rounded border border-border bg-muted px-1.5 font-mono sm:inline"
								aria-hidden="true">{shortcut}</kbd
							>
						</span>
					</button>

					<!--
						Phones (below md): menu · search · account. View site, theme
						and language move into the account sheet; from md up they
						stay in the bar, as before.
					-->
					<div class="hidden shrink-0 items-center gap-1 md:flex">
						<a
							href={resolve('/')}
							target="_blank"
							rel="noopener noreferrer"
							class={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'type-body ink-subdued')}
							title={m.admin_view_site_new_tab()}
						>
							<ExternalLink aria-hidden="true" />
							<span class="hidden lg:inline">{m.admin_view_site()}</span>
							<span class="sr-only lg:hidden">{m.admin_view_site()}</span>
							<span class="sr-only">({m.admin_opens_new_tab()})</span>
						</a>
						<ThemeToggle />
						<AdminLocaleToggle />
					</div>
					<AccountMenu user={data.user} onLogout={logout} />
				</header>

				<!--
					Page content. Padding and max-width belong to <PageShell>,
					which every page wraps its content in — applying them here
					too would double the padding on every page.
				-->
				<main id="main-content" tabindex="-1" class="flex-1 focus:outline-none" inert={mobileOpen}>
					{@render children()}
				</main>

				<!-- Keeps the end of the page clear of the phone tab bar and the search button. -->
				<div class="h-[calc(var(--admin-tabbar-h)+4rem)] shrink-0 lg:hidden" aria-hidden="true"></div>

				<!-- Phones: four destinations + More (opens the drawer). -->
				<div inert={mobileOpen}>
					<MobileTabBar
						role={data.user.role}
						enabledPlugins={data.enabledPlugins}
						counts={data.navCounts}
						moreOpen={mobileOpen}
						onMore={() => (mobileOpen = !mobileOpen)}
					/>
					<!--
						Phones: search in thumb reach (#367, Shopify mobile's round
						search button), bottom-left above the tab bar. Opens the same
						⌘K palette as the top-bar search. app.css places it clear of
						the safe areas, lifts it over a sticky primary bar and hides
						it while a SaveBar is on screen.
					-->
					<button
						type="button"
						onclick={openCommandPalette}
						data-admin-search-fab
						class="fixed z-20 grid h-12 w-12 place-items-center rounded-full border border-border bg-card text-foreground shadow-[var(--admin-shadow-overlay)] transition-transform hover:bg-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:translate-y-px motion-reduce:transition-none print:hidden lg:hidden"
						aria-label={m.admin_search_trigger()}
						title={m.admin_search_trigger()}
						aria-haspopup="dialog"
					>
						<Search class="h-5 w-5" aria-hidden="true" />
					</button>
				</div>

				<!-- ⌘K. Reads the same nav registry the sidebar does. -->
				<CommandPalette role={data.user.role} enabledPlugins={data.enabledPlugins} />
			</div>
		</div>

		<!-- Feedback layers, mounted once: navigation progress, toasts, confirm dialogs. -->
		<NavigationProgress />
		<Toaster />
		<ConfirmHost />
	</div>
{/if}
