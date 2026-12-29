<script lang="ts">
	/**
	 * Site type line (5.2): "Website" or "Online store", with a way to
	 * change it.
	 *
	 * The type is derived, not stored: a site with the optional shop
	 * plugin on is an online store (see $lib/plugins/site-type). This
	 * card only names what Settings → Features already decides, so the
	 * owner can see at a glance which kind of site this is.
	 *
	 * How it changes (#366):
	 *  - `action` (Home): "Change type" opens the two choices right here
	 *    and posts them to that form action. It used to link to Settings,
	 *    which showed this same card again above the real switch, so the
	 *    owner went round in a loop.
	 *  - `href` (Settings): a link to the Features card on the same page.
	 *  - neither: roles that cannot change settings see the type only.
	 *
	 * `compact` (#366/#367): once the type is chosen it is reference, not
	 * a task, so Home shows one short line instead of a full card and the
	 * phone's first screen goes to orders and content.
	 */
	import { enhance } from '$app/forms';
	import { Globe, Store } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages';
	import { SITE_TYPE_FIELD, siteTypeFromPlugins, type SiteType } from '$lib/plugins/site-type';
	import Card from './Card.svelte';
	import LinkAction from './kit/LinkAction.svelte';
	import Button from './kit/Button.svelte';

	let {
		enabledPlugins,
		href = null,
		action = null,
		compact = false,
		class: className = ''
	}: {
		enabledPlugins: ReadonlyArray<string> | null | undefined;
		href?: string | null;
		/** Form action that saves a new type in place (e.g. "?/siteType"). */
		action?: string | null;
		compact?: boolean;
		class?: string;
	} = $props();

	const type = $derived(siteTypeFromPlugins(enabledPlugins));
	const Icon = $derived(type === 'store' ? Store : Globe);
	const name = $derived(type === 'store' ? m.admin_site_type_store() : m.admin_site_type_website());
	const help = $derived(
		type === 'store' ? m.admin_site_type_store_help() : m.admin_site_type_website_help()
	);

	const choices: ReadonlyArray<{
		value: SiteType;
		icon: typeof Globe;
		title: () => string;
		help: () => string;
	}> = [
		{ value: 'website', icon: Globe, title: m.admin_site_type_website, help: m.admin_site_type_website_help },
		{ value: 'store', icon: Store, title: m.admin_site_type_store, help: m.admin_site_type_store_help }
	];

	let open = $state(false);
	let saving = $state(false);
	// svelte-ignore state_referenced_locally
	let picked = $state<SiteType>(type);
	const panelId = $props.id();

	function toggle() {
		picked = type;
		open = !open;
	}
</script>

{#snippet changeControl()}
	{#if action}
		<Button
			type="button"
			variant="ghost"
			size="sm"
			aria-expanded={open}
			aria-controls={panelId}
			onclick={toggle}
			data-site-type-change
		>
			{m.admin_site_type_change()}
		</Button>
	{:else if href}
		<LinkAction {href}>{m.admin_site_type_change()}</LinkAction>
	{/if}
{/snippet}

{#snippet picker()}
	{#if action && open}
		<form
			id={panelId}
			method="POST"
			{action}
			class="mt-3 space-y-2 border-t border-border pt-3"
			use:enhance={() => {
				saving = true;
				return async ({ update, result }) => {
					await update({ reset: false });
					saving = false;
					if (result.type === 'success') open = false;
				};
			}}
		>
			<fieldset class="space-y-2">
				<legend class="type-label mb-1.5">{m.admin_site_type_setup_legend()}</legend>
				{#each choices as option (option.value)}
					{@const ChoiceIcon = option.icon}
					<label
						class="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-input bg-background p-3 transition-colors hover:bg-muted/50 has-[:checked]:border-primary has-[:checked]:bg-muted/60 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
					>
						<input
							type="radio"
							name={SITE_TYPE_FIELD}
							value={option.value}
							bind:group={picked}
							class="mt-1 h-4 w-4 shrink-0 accent-primary"
						/>
						<ChoiceIcon class="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
						<span class="min-w-0">
							<span class="type-label block">{option.title()}</span>
							<span class="type-help ink-subdued block">{option.help()}</span>
						</span>
					</label>
				{/each}
			</fieldset>
			<p class="type-help ink-subdued">{m.admin_site_type_change_help()}</p>
			<div class="flex flex-wrap justify-end gap-2">
				<Button type="button" variant="outline" onclick={() => (open = false)}>
					{m.shop_admin_cancel()}
				</Button>
				<Button type="submit" disabled={saving || picked === type}>
					{m.admin_site_type_save()}
				</Button>
			</div>
		</form>
	{/if}
{/snippet}

{#if compact}
	<div class={className} data-site-type={type} data-site-type-compact>
		<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
			<Icon class="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
			<p class="type-help ink-subdued min-w-0">
				{m.admin_site_type_label()}:
				<span class="type-medium text-foreground">{name}</span>
			</p>
			<div class="flex shrink-0 items-center">
				{@render changeControl()}
			</div>
		</div>
		{@render picker()}
	</div>
{:else}
	<Card class={className}>
		<div class="flex flex-wrap items-center gap-x-3 gap-y-2" data-site-type={type}>
			<span
				class="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"
				aria-hidden="true"
			>
				<Icon class="h-4 w-4" />
			</span>
			<div class="min-w-0 flex-1">
				<p class="type-help ink-subdued">{m.admin_site_type_label()}</p>
				<p class="type-label text-foreground">
					{name}
					<span class="type-help ink-subdued font-normal">· {help}</span>
				</p>
			</div>
			<div class="flex shrink-0 items-center">
				{@render changeControl()}
			</div>
		</div>
		{@render picker()}
	</Card>
{/if}
