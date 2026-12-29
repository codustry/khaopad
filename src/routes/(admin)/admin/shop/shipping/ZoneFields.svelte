<script lang="ts">
	/**
	 * A shipping zone's fields (name, countries, rest of world), shared by
	 * the new-zone and zone pages. The page owns the form and its SaveBar.
	 */
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { Card, FormField, Stack, SwitchRow, TextInput } from '$lib/components/admin/kit';
	import { COUNTRY_CODES, countryName } from '$lib/shop/countries';

	let {
		name = '',
		countries = '',
		restOfWorld = false,
		errors = {}
	}: {
		name?: string;
		countries?: string;
		restOfWorld?: boolean;
		errors?: Record<string, string>;
	} = $props();

	const locale = getLocale();
	// Seeded once from the server; the inputs own the value afterwards.
	// svelte-ignore state_referenced_locally
	let typed = $state(countries);
	const preview = $derived(
		typed
			.split(/[\s,;]+/)
			.map((c) => c.trim().toUpperCase())
			.filter((c, i, all) => c && c !== '*' && all.indexOf(c) === i)
			.map((code) => ({ code, known: COUNTRY_CODES.includes(code), name: countryName(code, locale) }))
	);
</script>

<Card title={m.shop_shipadm_zone_details()}>
	<Stack>
		<FormField label={m.shop_shipadm_zone_name()} help={m.shop_shipadm_zone_name_help()} error={errors.name} required>
			{#snippet control(a)}
				<TextInput
					id={a.id}
					aria-describedby={a.describedBy}
					aria-invalid={a.invalid || undefined}
					name="name"
					maxlength={80}
					value={name}
					width="medium"
					required
				/>
			{/snippet}
		</FormField>
		<FormField
			label={m.shop_shipadm_zone_countries()}
			help={m.shop_shipadm_zone_countries_help()}
			error={errors.countries}
		>
			{#snippet control(a)}
				<TextInput
					id={a.id}
					aria-describedby={a.describedBy}
					aria-invalid={a.invalid || undefined}
					name="countries"
					bind:value={typed}
					placeholder="TH"
					autocomplete="off"
					autocapitalize="characters"
					spellcheck={false}
					class="uppercase"
				/>
			{/snippet}
		</FormField>
		{#if preview.length > 0}
			<ul class="flex flex-wrap gap-2" aria-label={m.shop_shipadm_zone_countries()}>
				{#each preview as c (c.code)}
					<li
						class="type-caption rounded-md px-2 py-0.5 {c.known
							? 'bg-muted'
							: 'bg-destructive/10 ink-critical'}"
					>
						{c.known ? `${c.code} · ${c.name}` : `${c.code} · ${m.shop_shipadm_unknown_code()}`}
					</li>
				{/each}
			</ul>
		{/if}
		<SwitchRow
			name="restOfWorld"
			checked={restOfWorld}
			label={m.shop_shipadm_zone_world()}
			description={m.shop_shipadm_zone_world_help()}
		/>
	</Stack>
</Card>
