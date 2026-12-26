<script lang="ts">
	/**
	 * The admin sidebar (5.2: rebuilt on Tonbab's sidebar).
	 *
	 * Look and behaviour from Tonbab (`src/lib/components/layout/Sidebar.svelte`):
	 *   - a near-white panel with a hairline edge; 256px wide, a 56px icon
	 *     rail when collapsed (the toggle is the panel button in the top
	 *     bar, owned by the layout and saved in localStorage);
	 *   - the site tile and a two-line identity (name, host) at the top;
	 *   - groups that fold, each remembered per browser, and the group
	 *     holding the current page always opens;
	 *   - a flat accent fill for the current item, 70% ink for the rest;
	 *   - the clicked item shows a spinner until the next page arrives;
	 *   - the account at the bottom, with a menu that names who and where.
	 *
	 * Kept from Khao Pad: groups follow the operator's tasks (Home,
	 * Content, Shop, Site, Plugins; sidebar-nav.ts), plugin groups appear
	 * only when the plugin is on, items are filtered by role, the
	 * Administration group lives behind the pinned Settings entry, count
	 * badges use the attention tone (a dot in the rail), and headings are
	 * sentence case with no tracking, which pulled Thai tone marks apart
	 * (AUDIT S9). Not taken from Tonbab: its inbox, app launcher,
	 * onboarding guide and settings registry, which are ERP features.
	 *
	 * The phone drawer (variant "drawer", opened by the tab bar's More)
	 * starts with Create shortcuts, never collapses, and has 44px rows.
	 */
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { slide } from 'svelte/transition';
	import {
		ChevronRight,
		ChevronsUpDown,
		ExternalLink,
		LoaderCircle,
		LogOut,
		Plus,
		UserCircle,
		X
	} from '@lucide/svelte';
	import { Avatar } from '$lib/components/ui';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from './admin-title';
	import { cn } from '$lib/utils';
	import ActionMenu, { type MenuAction } from './ActionMenu.svelte';
	import {
		isNavItemActive,
		isPendingNav,
		isPinnedNavHref,
		isSettingsHubGroup,
		listNavGroups,
		parseGroupState,
		quickCreateItems,
		type NavItem
	} from './sidebar-nav';
	import { isPluginEnabled } from '$lib/plugins/optional';

	type User = { name: string; role: string };

	let {
		user,
		onLogout,
		enabledPlugins = [],
		counts = {},
		siteName = null,
		variant = 'rail',
		collapsed: railCollapsed = false,
		onClose
	}: {
		user: User;
		onLogout?: () => void;
		/**
		 * Opt-in plugin slugs from site settings (#193), supplied by the
		 * admin layout's load. Filtering here rather than at registration
		 * keeps SSR and hydration in step: both render from the same
		 * static registry narrowed by the same array.
		 */
		enabledPlugins?: ReadonlyArray<string>;
		/** Badge counts by nav href, from the layout load. */
		counts?: Record<string, number>;
		/** The site's own name from settings; falls back to the engine name. */
		siteName?: string | null;
		/** `rail` = desktop (collapsible); `drawer` = mobile (close button). */
		variant?: 'rail' | 'drawer';
		/** Desktop icon rail. The layout owns and saves it; the drawer ignores it. */
		collapsed?: boolean;
		onClose?: () => void;
	} = $props();

	const collapsed = $derived(variant === 'rail' && railCollapsed);

	const currentPath = $derived(page.url.pathname);
	const groups = $derived(listNavGroups(enabledPlugins));
	const allItems = $derived(groups.flatMap((g) => g.items));

	function isActive(item: NavItem) {
		return isNavItemActive(currentPath, item, allItems);
	}

	function canSee(item: NavItem) {
		return !item.roles || (item.roles as readonly string[]).includes(user.role);
	}

	const visibleGroups = $derived(
		groups
			.map((g) => ({
				id: g.id,
				title: g.title,
				items: g.items.filter(
					(it) => canSee(it) && it.inSidebar !== false && !isPinnedNavHref(it.href)
				)
			}))
			.filter((g) => !isSettingsHubGroup(g.id))
			.filter((g) => g.items.length > 0)
	);

	const settingsItem = $derived(
		allItems.find((it) => it.href === '/admin/settings' && canSee(it)) ?? null
	);

	const createItems = $derived(
		variant === 'drawer'
			? quickCreateItems().filter(
					(it) => canSee(it) && (!it.plugin || isPluginEnabled(it.plugin, enabledPlugins))
				)
			: []
	);

	// ─── Folding groups ────────────────────────────────────────────────
	// Saved per browser; a group with no saved value is open. The first
	// group (Home) has no heading and never folds.
	const GROUPS_KEY = 'khaopad:cms:sidebar:groups';
	let groupOpen = $state<Record<string, boolean>>({});

	$effect(() => {
		try {
			groupOpen = parseGroupState(localStorage.getItem(GROUPS_KEY));
		} catch {
			// Storage blocked: every group open.
		}
	});

	// The group holding the current page opens, so a deep link never
	// lands inside a folded group.
	$effect(() => {
		for (const g of visibleGroups) {
			if (groupOpen[g.id] === false && g.items.some(isActive)) groupOpen[g.id] = true;
		}
	});

	function toggleGroup(id: string) {
		groupOpen[id] = groupOpen[id] === false;
		try {
			localStorage.setItem(GROUPS_KEY, JSON.stringify(groupOpen));
		} catch {
			// ignore quota / private mode
		}
	}

	const isOpen = (id: string, index: number) =>
		collapsed || index === 0 || groupOpen[id] !== false;

	// Folding animates, unless the reader asked for less motion.
	let reducedMotion = $state(false);
	$effect(() => {
		const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
		reducedMotion = mq.matches;
		const onChange = (e: MediaQueryListEvent) => (reducedMotion = e.matches);
		mq.addEventListener('change', onChange);
		return () => mq.removeEventListener('change', onChange);
	});

	const ROLE_LABELS: Record<string, () => string> = {
		super_admin: m.cms_role_super_admin,
		admin: m.cms_role_admin,
		editor: m.cms_role_editor,
		author: m.cms_role_author
	};
	const roleLabel = $derived(ROLE_LABELS[user.role]?.() ?? user.role);
	const displayName = $derived(adminBrand(siteName));

	const userMenu = $derived<MenuAction[]>([
		{ label: m.cms_profile(), href: resolve('/(admin)/admin/profile'), icon: UserCircle },
		{ label: m.admin_view_site(), href: resolve('/'), icon: ExternalLink, external: true },
		...(onLogout ? [{ label: m.account_sign_out(), onSelect: onLogout, icon: LogOut }] : [])
	]);

	// Rows: 36px with a mouse (Tonbab's py-2), 44px in the phone drawer.
	const row = $derived(
		cn(
			'relative flex items-center rounded-md px-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
			variant === 'drawer' ? 'min-h-11' : 'min-h-9',
			collapsed ? 'justify-center' : 'gap-3'
		)
	);
	const rowIdle =
		'text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground';
	const rowActive = 'bg-sidebar-accent text-sidebar-accent-foreground';
</script>

{#snippet itemBody(item: NavItem, active: boolean)}
	{@const Icon = item.icon}
	{@const count = counts[item.href] ?? 0}
	{#if !active && isPendingNav(navigating.to?.url, item.href)}
		<!-- Clicked; the next page is still loading. -->
		<LoaderCircle
			class="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none"
			aria-hidden="true"
		/>
	{:else}
		<Icon class="h-4 w-4 shrink-0" aria-hidden="true" />
	{/if}
	{#if collapsed}
		<span class="sr-only">{item.label()}</span>
		{#if count > 0}
			<span
				class="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-[color:var(--admin-attention)]"
				aria-hidden="true"
			></span>
			<span class="sr-only">{m.admin_nav_badge({ count: String(count) })}</span>
		{/if}
	{:else}
		<span class="min-w-0 flex-1 truncate">{item.label()}</span>
		{#if count > 0}
			<span
				class="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-[color:var(--admin-attention-subdued)] px-1.5 text-xs font-medium tabular-nums text-[color:var(--admin-attention-text)]"
			>
				<span aria-hidden="true">{count > 99 ? '99+' : count}</span>
				<span class="sr-only">{m.admin_nav_badge({ count: String(count) })}</span>
			</span>
		{/if}
	{/if}
{/snippet}

{#snippet navLink(item: NavItem)}
	{@const active = isActive(item)}
	{#if collapsed}
		<!-- The rail shows icons only: the name is sr-only text and a tooltip. -->
		<Tooltip.Root>
			<Tooltip.Trigger>
				{#snippet child({ props })}
					<a
						{...props}
						href={resolve(item.href)}
						class={cn(row, active ? rowActive : rowIdle)}
						aria-current={active ? 'page' : undefined}
					>
						{@render itemBody(item, active)}
					</a>
				{/snippet}
			</Tooltip.Trigger>
			<Tooltip.Content side="right">{item.label()}</Tooltip.Content>
		</Tooltip.Root>
	{:else}
		<a
			href={resolve(item.href)}
			class={cn(row, active ? rowActive : rowIdle)}
			aria-current={active ? 'page' : undefined}
		>
			{@render itemBody(item, active)}
		</a>
	{/if}
{/snippet}

<aside
	class={cn(
		'flex h-full flex-col border-r border-sidebar-border bg-sidebar-background text-sidebar-foreground',
		'transition-[width] duration-200 ease-out motion-reduce:transition-none',
		collapsed ? 'w-14' : variant === 'drawer' ? 'w-72 max-w-[85vw]' : 'w-64'
	)}
>
	<Tooltip.Provider delayDuration={200}>
		<!-- Site: tile, name and host. Same 56px as the top bar. -->
		<div class={cn('flex h-14 shrink-0 items-center gap-1 px-2', collapsed && 'justify-center')}>
			<a
				href={resolve('/(admin)/admin/dashboard')}
				class={cn(
					'flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1.5 transition-colors hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
					collapsed && 'flex-none justify-center'
				)}
				title={displayName}
			>
				<span
					class="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sidebar-primary text-sm font-semibold text-sidebar-primary-foreground"
					aria-hidden="true"
				>
					{displayName.trim().charAt(0).toUpperCase() || 'K'}
				</span>
				{#if collapsed}
					<span class="sr-only">{displayName}</span>
				{:else}
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm font-semibold">{displayName}</span>
						<span class="block truncate text-xs text-sidebar-foreground/60">{page.url.host}</span>
					</span>
				{/if}
			</a>
			{#if variant === 'drawer' && onClose}
				<button
					type="button"
					onclick={onClose}
					class="grid h-11 w-11 shrink-0 place-items-center rounded-md text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
					aria-label={m.admin_menu_close()}
				>
					<X class="h-4 w-4" aria-hidden="true" />
				</button>
			{/if}
		</div>

		<!-- Navigation groups (the only scrolling part) -->
		<nav
			class="flex-1 overflow-y-auto overflow-x-hidden px-2 py-2"
			aria-label={m.admin_nav_label()}
		>
			{#if createItems.length > 0}
				<div class="mb-4">
					<div class="px-2 pb-1 text-xs font-medium text-sidebar-foreground/60">
						{m.admin_quick_create()}
					</div>
					<ul class="grid grid-cols-1 gap-1">
						{#each createItems as item (item.href)}
							{@const Icon = item.icon}
							<li>
								<a
									href={resolve(item.href)}
									class={cn(row, rowIdle, 'border border-sidebar-border')}
								>
									<Plus class="h-4 w-4 shrink-0" aria-hidden="true" />
									<span class="min-w-0 flex-1 truncate">{item.label()}</span>
									<Icon class="h-4 w-4 shrink-0 text-sidebar-foreground/60" aria-hidden="true" />
								</a>
							</li>
						{/each}
					</ul>
				</div>
			{/if}
			{#each visibleGroups as group, i (group.id)}
				{@const open = isOpen(group.id, i)}
				<div class="mb-4 last:mb-0">
					{#if collapsed}
						{#if i > 0}<div class="mx-1 mb-2 h-px bg-sidebar-border"></div>{/if}
					{:else if i > 0}
						<!-- The first group (Home) needs no heading. -->
						<button
							type="button"
							onclick={() => toggleGroup(group.id)}
							aria-expanded={open}
							aria-controls={`nav-group-${group.id}`}
							class={cn(
								'mb-1 flex w-full items-center gap-1 rounded-md px-2 text-left text-xs font-medium text-sidebar-foreground/60 transition-colors hover:bg-sidebar-accent/40 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
								variant === 'drawer' ? 'min-h-11' : 'min-h-7'
							)}
						>
							<span class="min-w-0 flex-1 truncate">{group.title()}</span>
							<ChevronRight
								class={cn(
									'h-3.5 w-3.5 shrink-0 text-sidebar-foreground/50 transition-transform duration-150 motion-reduce:transition-none',
									open && 'rotate-90'
								)}
								aria-hidden="true"
							/>
						</button>
					{/if}
					{#if open}
						<ul
							id={`nav-group-${group.id}`}
							class="space-y-0.5"
							transition:slide={{ duration: reducedMotion ? 0 : 150 }}
						>
							{#each group.items as item (item.href)}
								<li>{@render navLink(item)}</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/each}
		</nav>

		<!-- Pinned footer: Settings + account, outside the scroll area -->
		<div class="shrink-0 space-y-1 border-t border-sidebar-border p-2">
			{#if settingsItem}
				{@render navLink(settingsItem)}
			{/if}
			<!-- grid: stretches the menu's inline-flex root to the full width. -->
			<div class="grid">
			<ActionMenu
				items={userMenu}
				label={m.admin_user_menu({ name: user.name })}
				align="start"
				placement="top"
				menuClass={collapsed ? 'w-60' : 'w-full max-w-none'}
				triggerClass={cn(
					'flex w-full min-w-0 items-center gap-2 rounded-lg p-1.5 text-left transition-colors hover:bg-sidebar-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
					variant === 'drawer' && 'min-h-11',
					collapsed && 'justify-center'
				)}
			>
				{#snippet trigger()}
					<Avatar name={user.name} size={collapsed ? 'sm' : 'md'} />
					{#if !collapsed}
						<span class="min-w-0 flex-1">
							<span class="block truncate text-sm font-medium">{user.name}</span>
							<span class="block truncate text-xs text-sidebar-foreground/60">{roleLabel}</span>
						</span>
						<ChevronsUpDown class="h-4 w-4 shrink-0 text-sidebar-foreground/50" aria-hidden="true" />
					{/if}
				{/snippet}
				{#snippet header()}
					<div class="truncate text-sm font-medium">{user.name}</div>
					<div class="truncate text-xs text-muted-foreground">{roleLabel} · {displayName}</div>
				{/snippet}
			</ActionMenu>
			</div>
		</div>
	</Tooltip.Provider>
</aside>
