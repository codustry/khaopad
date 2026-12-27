<script lang="ts">
	/**
	 * Site type line (5.2): "Website" or "Online store", with a link to
	 * where it changes.
	 *
	 * The type is derived, not stored: a site with the optional shop
	 * plugin on is an online store (see $lib/plugins/site-type). This
	 * card only names what Settings → Features already decides, so the
	 * owner can see at a glance which kind of site this is.
	 *
	 * `href` is the Features card (Settings) or null for roles that cannot
	 * change settings, who see the type without a link.
	 */
	import { Globe, Store } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages';
	import { siteTypeFromPlugins } from '$lib/plugins/site-type';
	import Card from './Card.svelte';
	import LinkAction from './kit/LinkAction.svelte';

	let {
		enabledPlugins,
		href = null,
		class: className = ''
	}: {
		enabledPlugins: ReadonlyArray<string> | null | undefined;
		href?: string | null;
		class?: string;
	} = $props();

	const type = $derived(siteTypeFromPlugins(enabledPlugins));
	const Icon = $derived(type === 'store' ? Store : Globe);
	const name = $derived(type === 'store' ? m.admin_site_type_store() : m.admin_site_type_website());
	const help = $derived(
		type === 'store' ? m.admin_site_type_store_help() : m.admin_site_type_website_help()
	);
</script>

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
		{#if href}
			<div class="flex shrink-0 items-center">
				<LinkAction {href}>{m.admin_site_type_change()}</LinkAction>
			</div>
		{/if}
	</div>
</Card>
