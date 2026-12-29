<script lang="ts" module>
	export type LocaleFieldDef = {
		/** Field-name prefix; each input is posted as `${prefix}_${locale}`. */
		prefix: string;
		label: string;
		multiline?: boolean;
		maxlength?: number;
	};
</script>

<script lang="ts">
	/**
	 * #202 — a group of short per-locale fields (e.g. hero title + subtitle)
	 * with one input per entry of the site's `supportedLocales`.
	 *
	 * The locale list comes from settings, never from code, so adding a
	 * language shows its fields without a deploy. One compact `LocaleTabs`
	 * switch serves the whole group: a dot per locale says whether it is
	 * filled (green) or a visitor will get fallback text (amber), and an
	 * empty field says which language visitors see instead.
	 *
	 * Every locale's inputs stay in the DOM (LocaleTabs only hides inactive
	 * panels), so one save posts every language and the form action can
	 * build the map with `readLocaleMap()`.
	 */
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import LocaleTabs, { type LocaleTab } from './LocaleTabs.svelte';
	import Field from './Field.svelte';
	import TextInput from './kit/TextInput.svelte';
	import Textarea from './kit/Textarea.svelte';
	import {
		localeDisplayName,
		localeFieldName,
		localeGroupState,
		resolveLocaleText
	} from '$lib/i18n/locale-fields';

	let {
		locales,
		fields,
		values = $bindable({}),
		fallbacks = ['en'],
		builtInFallback,
		requiredLocales = [],
		label,
		class: className = ''
	}: {
		/** Locale codes in display order (see `orderLocales`). */
		locales: string[];
		fields: LocaleFieldDef[];
		/** `{ [prefix]: { [locale]: text } }`. */
		values?: Record<string, Record<string, string>>;
		/** Where a blank locale falls back to on the public site, in order. */
		fallbacks?: string[];
		/** What visitors see when no fallback has text either. */
		builtInFallback?: (language: string) => string;
		/** Locales whose fields must be filled (e.g. `en`, the fallback). */
		requiredLocales?: string[];
		/** Accessible name of the language switch. */
		label?: string;
		class?: string;
	} = $props();

	const uiLocale = getLocale();
	const name = (code: string) => localeDisplayName(code, uiLocale);

	let active = $state(locales[0] ?? '');
	// A locale removed from the list (or not there yet) must not leave the
	// switch pointing at nothing.
	$effect(() => {
		if (!locales.includes(active)) active = locales[0] ?? '';
	});

	const maps = $derived(fields.map((f) => values[f.prefix] ?? {}));
	const tabs: LocaleTab[] = $derived(
		locales.map((code) => {
			const s = localeGroupState(maps, code);
			const required = requiredLocales.includes(code);
			return {
				code,
				label: code.toUpperCase(),
				state: required && s !== 'complete' ? 'missing' : s
			};
		})
	);
	const filled = $derived(tabs.filter((t) => t.state === 'complete').length);

	// One-way value + oninput rather than `bind:value`: a locale added
	// after load has no key yet, and binding `undefined` into an input
	// with a fallback value is a Svelte runtime error.
	function setValue(prefix: string, loc: string, v: string) {
		values[prefix] = { ...(values[prefix] ?? {}), [loc]: v };
	}

	function hint(prefix: string, loc: string): string | null {
		const map = values[prefix] ?? {};
		if (map[loc]?.trim()) return null;
		const r = resolveLocaleText(
			map,
			loc,
			fallbacks.filter((f) => f !== loc)
		);
		if (r) return m.admin_locale_fields_fallback({ language: name(loc), source: name(r.from) });
		return builtInFallback ? builtInFallback(name(loc)) : null;
	}

	function placeholder(prefix: string, loc: string): string {
		const map = values[prefix] ?? {};
		const r = resolveLocaleText(
			map,
			loc,
			fallbacks.filter((f) => f !== loc)
		);
		return r && r.from !== loc ? r.text : '';
	}
</script>

<div class={className}>
	{#if locales.length > 1}
		<p class="type-help text-muted-foreground mb-2" aria-live="polite">
			{m.admin_locale_fields_summary({ filled, total: locales.length })}
		</p>
	{/if}
	<LocaleTabs locales={tabs} bind:active {label} panel={localePanel} />
</div>

{#snippet localePanel(loc: string)}
	<p class="type-subheading" lang={uiLocale}>
		{name(loc)} <span class="type-help text-muted-foreground font-mono">({loc})</span>
	</p>
	{#each fields as f (f.prefix)}
		{@const fieldName = localeFieldName(f.prefix, loc)}
		{@const h = hint(f.prefix, loc)}
		{@const required = requiredLocales.includes(loc)}
		<Field label={f.label} id={fieldName} help={required ? undefined : (h ?? undefined)} {required}>
			{#snippet control(a)}
				{#if f.multiline}
					<Textarea
						id={a.id}
						aria-describedby={a.describedBy}
						name={fieldName}
						lang={loc}
						rows={2}
						{required}
						maxlength={f.maxlength}
						placeholder={placeholder(f.prefix, loc)}
						value={values[f.prefix]?.[loc] ?? ''}
						oninput={(e) => setValue(f.prefix, loc, e.currentTarget.value)}
					/>
				{:else}
					<TextInput
						id={a.id}
						aria-describedby={a.describedBy}
						name={fieldName}
						lang={loc}
						{required}
						maxlength={f.maxlength}
						placeholder={placeholder(f.prefix, loc)}
						value={values[f.prefix]?.[loc] ?? ''}
						oninput={(e) => setValue(f.prefix, loc, e.currentTarget.value)}
					/>
				{/if}
			{/snippet}
		</Field>
	{/each}
{/snippet}
