<script lang="ts">
	/**
	 * Shipping (#172): zones in match order, warnings when checkout would
	 * charge nothing, and a rate tester that runs the checkout's own
	 * quoteShipping(). Zones open their methods; methods open their rates.
	 */
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { ArrowDown, ArrowUp, Globe, Plus, Truck } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import {
		ActionMenu,
		Badge,
		Banner,
		Button,
		Card,
		EmptyState,
		FormField,
		LinkAction,
		List,
		Page,
		Select,
		Stack,
		TextInput
	} from '$lib/components/admin/kit';
	import { submitAction, toast } from '$lib/components/admin';
	import { countryName, countryOptions, DEFAULT_COUNTRY } from '$lib/shop/countries';
	import { formatMoney } from '$lib/i18n/format';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const locale = getLocale();
	const countries = countryOptions(locale);

	function countriesText(codes: string[]): string {
		const names = codes.filter((c) => c !== '*').map((c) => countryName(c, locale));
		if (codes.includes('*')) names.push(m.shop_shipadm_world());
		if (names.length <= 3) return names.join(', ');
		return m.shop_shipadm_countries_more({
			list: names.slice(0, 3).join(', '),
			count: String(names.length - 3)
		});
	}

	const zoneName = (id: string) => data.zones.find((z) => z.id === id)?.name ?? '';

	async function move(id: string, direction: 'up' | 'down') {
		try {
			await submitAction('?/moveZone', { id, direction });
		} catch {
			toast.error(m.shop_shipadm_move_failed());
		}
	}

	const test = $derived(form && 'test' in form ? form.test : null);
	let testing = $state(false);
</script>

<svelte:head>
	<title>{m.shop_shipadm_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.shop_shipadm_title()}
	description={m.shop_shipadm_intro()}
	width="narrow"
	backHref={resolve('/(admin)/admin/settings')}
	backLabel={m.cms_settings()}
	primaryAction={{
		label: m.shop_shipadm_add_zone(),
		href: resolve('/(admin)/admin/shop/shipping/new'),
		icon: Plus
	}}
>
	<Stack gap="section">
		{#if page.url.searchParams.get('deleted') === '1'}
			<Banner tone="success">
				{m.shop_shipadm_zone_deleted()}
				{#if page.url.searchParams.get('cod') === 'off'}{m.shop_shipadm_zone_deleted_cod()}{/if}
			</Banner>
		{/if}
		{#if !data.health.configured}
			<Banner tone="critical" title={m.shop_shipadm_none_title()}>
				{m.shop_shipadm_none_body()}
			</Banner>
		{:else if !data.health.hasFallback}
			<Banner tone="attention" title={m.shop_shipadm_no_world_title()}>
				{m.shop_shipadm_no_world_body()}
			</Banner>
		{/if}

		<Card title={m.shop_shipadm_zones()} description={m.shop_shipadm_zones_help()} flush>
			{#if data.zones.length === 0}
				<EmptyState
					class="border-0"
					icon={Truck}
					title={m.shop_shipadm_empty_title()}
					description={m.shop_shipadm_empty_body()}
				>
					{#snippet action()}
						<Button href={resolve('/(admin)/admin/shop/shipping/new')}>
							<Plus class="h-4 w-4" aria-hidden="true" />
							{m.shop_shipadm_add_zone()}
						</Button>
					{/snippet}
				</EmptyState>
			{:else}
				<List label={m.shop_shipadm_zones()}>
					{#each data.zones as zone, i (zone.id)}
						<li class="flex items-center gap-1 pe-2">
							<a
								href={resolve('/(admin)/admin/shop/shipping/[zoneId]', { zoneId: zone.id })}
								class="flex min-h-[var(--admin-row-h)] min-w-0 flex-1 items-center gap-3 py-2.5 ps-[var(--admin-space-card)] transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
							>
								<span
									class="type-caption grid h-8 w-8 shrink-0 place-items-center rounded-md bg-muted tabular-nums ink-subdued"
									aria-label={m.shop_shipadm_order_n({ n: String(i + 1) })}
								>
									{#if zone.countryCodes.includes('*')}
										<Globe class="h-4 w-4" aria-hidden="true" />
									{:else}
										{i + 1}
									{/if}
								</span>
								<span class="min-w-0 flex-1">
									<span class="type-label block truncate">{zone.name}</span>
									<span class="type-help block ink-subdued">
										{countriesText(zone.countryCodes)} · {m.shop_shipadm_methods_count({
											count: String(zone.liveCount)
										})}
									</span>
									{#if zone.issue}
										<span class="mt-1 flex">
											<Badge
												status="warning"
												tone="warning"
												label={zone.issue === 'only_free_over'
													? m.shop_shipadm_issue_free_only()
													: m.shop_shipadm_issue_no_methods()}
											/>
										</span>
									{/if}
								</span>
							</a>
							{#if data.zones.length > 1}
								<ActionMenu
									iconOnly
									variant="ghost"
									label={m.shop_shipadm_zone_actions({ name: zone.name })}
									items={[
										{
											label: m.shop_shipadm_move_up(),
											icon: ArrowUp,
											disabled: i === 0,
											onSelect: () => move(zone.id, 'up')
										},
										{
											label: m.shop_shipadm_move_down(),
											icon: ArrowDown,
											disabled: i === data.zones.length - 1,
											onSelect: () => move(zone.id, 'down')
										}
									]}
								/>
							{/if}
						</li>
					{/each}
				</List>
			{/if}
		</Card>

		<Card title={m.shop_shipadm_tester()} description={m.shop_shipadm_tester_help()}>
			<form
				method="POST"
				action="?/test"
				class="flex flex-col gap-[var(--admin-space-stack)]"
				use:enhance={() => {
					testing = true;
					return async ({ update }) => {
						await update({ reset: false, invalidateAll: false });
						testing = false;
					};
				}}
			>
				<div class="grid gap-[var(--admin-space-stack)] sm:grid-cols-3 [&>*]:min-w-0">
					<FormField
						label={m.shop_shipadm_test_country()}
						error={test && 'error' in test && test.error === 'country'
							? m.shop_shipadm_err_country_pick()
							: undefined}
					>
						{#snippet control(a)}
							<Select
								id={a.id}
								aria-describedby={a.describedBy}
								name="country"
								value={test?.input.country || DEFAULT_COUNTRY}
							>
								{#each countries as c (c.code)}
									<option value={c.code}>{c.name}</option>
								{/each}
							</Select>
						{/snippet}
					</FormField>
					<FormField
						label={m.shop_shipadm_test_weight()}
						error={test && 'error' in test && test.error === 'weight'
							? m.shop_shipadm_err_grams()
							: undefined}
					>
						{#snippet control(a)}
							<TextInput
								id={a.id}
								aria-describedby={a.describedBy}
								aria-invalid={a.invalid || undefined}
								name="weight"
								inputmode="numeric"
								value={test?.input.weight ?? '1000'}
								suffix={m.shop_shipadm_unit_grams()}
								class="tabular-nums"
							/>
						{/snippet}
					</FormField>
					<FormField
						label={m.shop_shipadm_test_subtotal()}
						error={test && 'error' in test && test.error === 'subtotal'
							? m.shop_shipadm_err_money()
							: undefined}
					>
						{#snippet control(a)}
							<TextInput
								id={a.id}
								aria-describedby={a.describedBy}
								aria-invalid={a.invalid || undefined}
								name="subtotal"
								inputmode="decimal"
								value={test?.input.subtotal ?? '500'}
								prefix="฿"
								class="tabular-nums"
							/>
						{/snippet}
					</FormField>
				</div>
				<div>
					<Button type="submit" variant="outline" disabled={testing}>
						{m.shop_shipadm_test_run()}
					</Button>
				</div>
			</form>

			{#if test && 'quotes' in test && test.quotes}
				<div aria-live="polite" data-testid="shipping-test-result">
					{#if test.quotes.length === 0}
						<Banner tone="critical" title={m.shop_shipadm_test_none_title()}>
							{m.shop_shipadm_test_none_body()}
						</Banner>
					{:else}
						<p class="type-help mb-2 ink-subdued">
							{m.shop_shipadm_test_zone({ zone: zoneName(test.quotes[0].zoneId) })}
						</p>
						<ul class="divide-y divide-border rounded-[var(--admin-radius-control)] border border-border">
							{#each test.quotes as q, qi (q.methodId)}
								<li class="flex min-h-[var(--admin-row-h)] items-center gap-3 px-3 py-2">
									<span class="type-body min-w-0 flex-1">
										{q.name}
										{#if qi === 0}
											<span class="type-help ink-subdued">· {m.shop_shipadm_test_default()}</span>
										{/if}
									</span>
									<span class="type-body tabular-nums type-medium" data-amount={q.amountSatang}>
										{q.amountSatang === 0 ? m.shop_shipadm_free() : formatMoney(q.amountSatang, locale)}
									</span>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/if}
			<p class="type-help ink-subdued">{m.shop_shipadm_tester_scope()}</p>
		</Card>

		<p class="type-help ink-subdued">
			{m.shop_shipadm_cod_note()}
			<LinkAction href={resolve('/(admin)/admin/shop/payments')}>{m.shop_admin_payments()}</LinkAction>
		</p>
	</Stack>
</Page>
