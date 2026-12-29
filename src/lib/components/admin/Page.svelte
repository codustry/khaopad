<script lang="ts">
	/**
	 * An admin page: the shell (width, padding) and the header (back link,
	 * title, status badges, actions) in one component, so pages stop
	 * composing PageShell + PageHeader by hand.
	 *
	 * ## Actions (Polaris page rules)
	 *
	 * - One `primaryAction`: the solid button, top right.
	 * - Up to three `secondaryActions` as outline buttons. Any beyond three
	 *   go into the "More actions" menu, and below `sm` all of them do, so
	 *   the header never wraps into a wall of buttons on a phone.
	 * - `moreActions` always live in the menu. Destructive actions go here
	 *   with `tone: 'critical'`; they never render as a solid red header
	 *   button (AUDIT X8).
	 * - Below `sm` the primary action becomes one round icon button (#367,
	 *   Shopify mobile) when it has an icon, or when it is a create link
	 *   (`href` ending in `/new`, drawn as "+"). Its label stays the
	 *   button's accessible name and tooltip. A text-only action (Save,
	 *   Restore) keeps its label: there is no icon that says it better.
	 * - Record arrows (`pagination`) show from `sm`; a phone goes back to
	 *   the list instead, so the title and badges keep the row.
	 * - No actions at the bottom of the page. Save lives in the header and
	 *   in the SaveBar, which are the same action (`form` on the action
	 *   submits the page's form by id).
	 *
	 * ## Width (required on every admin page)
	 *
	 * `width="narrow"` (672px: forms, settings, profile), `"default"`
	 * (1000px: editors and detail pages with a sidebar column) or `"wide"`
	 * (1400px: lists, tables, dashboards). The column is centred beside
	 * the sidebar; gutters and the header → content gap come from the kit
	 * tokens. See PageShell.svelte. Every +page.svelte renders through
	 * this component with an explicit width (page-layout.node.test.ts).
	 */
	import { ChevronLeft, ChevronRight, ExternalLink, Plus } from '@lucide/svelte';
	import Button from './kit/Button.svelte';
	import { cn } from '$lib/utils';
	import * as m from '$lib/paraglide/messages';
	import PageShell, { type ShellWidth } from './PageShell.svelte';
	import PageHeader, { type Crumb } from './PageHeader.svelte';
	import ActionMenu, { type MenuAction } from './ActionMenu.svelte';
	import SectionTabs from './SectionTabs.svelte';
	import { phonePrimaryKind } from './page-actions';
	import type { Snippet } from 'svelte';

	type PrimaryAction = MenuAction & {
		/** Shows the saving label and disables the button. */
		loading?: boolean;
		loadingLabel?: string;
		/** Icon for the phone's round button only; the desktop button stays text. */
		phoneIcon?: MenuAction['icon'];
	};

	const MAX_SECONDARY = 3;

	let {
		title,
		description,
		width = 'default',
		backHref,
		backLabel,
		breadcrumbs,
		titleMeta,
		primaryAction,
		secondaryActions = [],
		moreActions = [],
		banner,
		pagination,
		stickyPrimary = false,
		class: className = '',
		children
	}: {
		title: string;
		description?: string;
		width?: ShellWidth;
		backHref?: string;
		backLabel?: string;
		/** Only for a depth of three or more; otherwise use `backHref`. */
		breadcrumbs?: Crumb[];
		titleMeta?: Snippet;
		primaryAction?: PrimaryAction;
		secondaryActions?: MenuAction[];
		moreActions?: MenuAction[];
		/** Page-level banner above the content (supplemental-start). */
		banner?: Snippet;
		/**
		 * Record arrows (‹ ›) for detail pages: previous / next record of
		 * the list the user came from. A missing href renders disabled.
		 */
		/**
		 * Phones: the primary action becomes a full-width bar above the tab
		 * bar (thumb reach) instead of a header button.
		 */
		stickyPrimary?: boolean;
		pagination?: {
			prevHref?: string | null;
			nextHref?: string | null;
			prevLabel: string;
			nextLabel: string;
		};
		class?: string;
		children: Snippet;
	} = $props();

	const visibleSecondary = $derived(secondaryActions.slice(0, MAX_SECONDARY));
	const overflow = $derived([...secondaryActions.slice(MAX_SECONDARY), ...moreActions]);
	/** Below `sm`: every secondary action folds into the menu. */
	const mobileMenu = $derived([...secondaryActions, ...moreActions]);
	const hasActions = $derived(
		Boolean(primaryAction) ||
			secondaryActions.length > 0 ||
			moreActions.length > 0 ||
			Boolean(pagination)
	);
	/** The phone form of the primary action: its icon, or "+" for a create link. */
	const compactIcon = $derived(
		phonePrimaryKind(primaryAction) === 'create'
			? Plus
			: (primaryAction?.phoneIcon ?? primaryAction?.icon ?? undefined)
	);
	const arrow =
		'inline-flex h-11 w-11 items-center justify-center rounded-[var(--admin-radius-control)] border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:w-9';
</script>

{#snippet actionButton(action: MenuAction, variant: 'default' | 'outline', loading = false, loadingLabel = '')}
	{@const Icon = action.icon}
	{#if action.href}
		<Button
			href={action.href}
			{variant}
			target={action.external ? '_blank' : undefined}
			rel={action.external ? 'noopener noreferrer' : undefined}
			aria-disabled={action.disabled ? 'true' : undefined}
		>
			{#if Icon}<Icon aria-hidden="true" />{/if}
			{action.label}
			{#if action.external && !Icon}<ExternalLink class="opacity-70" aria-hidden="true" />{/if}
		</Button>
	{:else}
		<Button
			type={action.form ? 'submit' : 'button'}
			form={action.form}
			formaction={action.formaction}
			{variant}
			disabled={action.disabled || loading}
			onclick={action.onSelect}
			class={action.tone === 'critical' ? 'text-destructive' : ''}
		>
			{#if Icon}<Icon aria-hidden="true" />{/if}
			{loading && loadingLabel ? loadingLabel : action.label}
		</Button>
	{/if}
{/snippet}

{#snippet compactPrimary(action: PrimaryAction, Icon: NonNullable<MenuAction['icon']>)}
	{@const name = action.loading && action.loadingLabel ? action.loadingLabel : action.label}
	{#if action.href}
		<Button
			href={action.href}
			size="icon"
			class="rounded-full"
			aria-label={name}
			title={name}
			target={action.external ? '_blank' : undefined}
			rel={action.external ? 'noopener noreferrer' : undefined}
			aria-disabled={action.disabled ? 'true' : undefined}
			data-page-primary-compact
		>
			<Icon aria-hidden="true" />
		</Button>
	{:else}
		<Button
			type={action.form ? 'submit' : 'button'}
			form={action.form}
			formaction={action.formaction}
			size="icon"
			class="rounded-full"
			aria-label={name}
			title={name}
			disabled={action.disabled || action.loading}
			onclick={action.onSelect}
			data-page-primary-compact
		>
			<Icon aria-hidden="true" />
		</Button>
	{/if}
{/snippet}

<PageShell {width} class={cn(className, stickyPrimary && primaryAction && 'pb-16 lg:pb-0')}>
	<PageHeader {title} {description} {backHref} {backLabel} {breadcrumbs} {titleMeta}>
		{#snippet actions()}
			{#if hasActions}
				{#if pagination}
					<nav aria-label={m.admin_record_pagination()} class="hidden items-center gap-1 sm:flex">
						{#if pagination.prevHref}
							<a href={pagination.prevHref} rel="prev" class="{arrow} hover:bg-muted" aria-label={pagination.prevLabel} title={pagination.prevLabel}>
								<ChevronLeft class="h-4 w-4" aria-hidden="true" />
							</a>
						{:else}
							<span class="{arrow} opacity-40" aria-hidden="true"><ChevronLeft class="h-4 w-4" /></span>
						{/if}
						{#if pagination.nextHref}
							<a href={pagination.nextHref} rel="next" class="{arrow} hover:bg-muted" aria-label={pagination.nextLabel} title={pagination.nextLabel}>
								<ChevronRight class="h-4 w-4" aria-hidden="true" />
							</a>
						{:else}
							<span class="{arrow} opacity-40" aria-hidden="true"><ChevronRight class="h-4 w-4" /></span>
						{/if}
					</nav>
				{/if}
				{#if visibleSecondary.length}
					<div class="hidden items-center gap-2 sm:flex">
						{#each visibleSecondary as action (action.label)}
							{@render actionButton(action, 'outline')}
						{/each}
					</div>
				{/if}
				{#if overflow.length}
					<div class="hidden sm:block">
						<ActionMenu items={overflow} label={m.admin_more_actions()} />
					</div>
				{/if}
				{#if mobileMenu.length}
					<div class="sm:hidden">
						<ActionMenu items={mobileMenu} label={m.admin_more_actions()} iconOnly />
					</div>
				{/if}
				{#if primaryAction}
					{#if compactIcon && !stickyPrimary}
						<!-- Phones: one round icon button, named by its label. -->
						<div class="sm:hidden">{@render compactPrimary(primaryAction, compactIcon)}</div>
					{/if}
					<div class={stickyPrimary ? 'hidden lg:block' : compactIcon ? 'hidden sm:contents' : 'contents'}>
						{@render actionButton(
							primaryAction,
							'default',
							primaryAction.loading,
							primaryAction.loadingLabel
						)}
					</div>
				{/if}
			{/if}
		{/snippet}
	</PageHeader>

	<!-- Sibling screens of the area (Shop, Settings) when this page is one. -->
	<SectionTabs />

	{#if banner}
		<div class="mb-[var(--admin-space-section)]">{@render banner()}</div>
	{/if}

	{@render children()}
</PageShell>

{#if stickyPrimary && primaryAction}
	{@const Icon = primaryAction.icon}
	<div
		data-admin-sticky-primary
		class="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 border-t border-border bg-card px-4 py-3 lg:hidden"
	>
		{#if primaryAction.href}
			<Button href={primaryAction.href} class="h-11 w-full">
				{#if Icon}<Icon aria-hidden="true" />{/if}{primaryAction.label}
			</Button>
		{:else}
			<Button
				type={primaryAction.form ? 'submit' : 'button'}
				form={primaryAction.form}
				formaction={primaryAction.formaction}
				class="h-11 w-full"
				disabled={primaryAction.disabled || primaryAction.loading}
				onclick={primaryAction.onSelect}
			>
				{#if Icon}<Icon aria-hidden="true" />{/if}{primaryAction.loading && primaryAction.loadingLabel
					? primaryAction.loadingLabel
					: primaryAction.label}
			</Button>
		{/if}
	</div>
{/if}
