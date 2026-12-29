<script lang="ts">
	/**
	 * A shipping method and its rates (#172). The rate type decides which
	 * columns exist: flat = one amount; free over = one threshold;
	 * weight/price tiers = rows of "up to" + amount, the last row open
	 * ("and above"). Each row shows the range it covers, so a gap or an
	 * overlap is visible before saving; the server checks it again.
	 *
	 * Fields only; the page owns the <form> and its one SaveBar.
	 */
	import { Plus, X } from '@lucide/svelte';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import {
		Button,
		Card,
		FormField,
		Section,
		Select,
		Stack,
		SwitchRow,
		TextInput
	} from '$lib/components/admin/kit';
	import { formatMoney } from '$lib/i18n/format';
	import { grams, rateTypeHelp, rateTypeLabel } from './rate-summary';

	type Row = { bound: string; amount: string };
	type RateType = 'flat' | 'weight_bracket' | 'price_bracket' | 'free_over';

	let {
		name = '',
		rateType: initialType = 'flat',
		active = true,
		minWeight = '',
		maxWeight = '',
		minSubtotal = '',
		maxSubtotal = '',
		rates = [],
		errors = {}
	}: {
		name?: string;
		rateType?: string;
		active?: boolean;
		minWeight?: string;
		maxWeight?: string;
		minSubtotal?: string;
		maxSubtotal?: string;
		rates?: Row[];
		errors?: Record<string, string>;
	} = $props();

	const locale = getLocale();
	const TYPES: RateType[] = ['flat', 'free_over', 'weight_bracket', 'price_bracket'];
	const DEFAULTS: Record<RateType, Row[]> = {
		flat: [{ bound: '', amount: '' }],
		free_over: [{ bound: '', amount: '' }],
		weight_bracket: [
			{ bound: '1000', amount: '' },
			{ bound: '', amount: '' }
		],
		price_bracket: [
			{ bound: '500', amount: '' },
			{ bound: '', amount: '' }
		]
	};

	// Seeded once from the server; the inputs own the values afterwards.
	// Each type keeps its own rows, so trying another type and coming
	// back does not lose what was typed.
	// svelte-ignore state_referenced_locally
	let rateType = $state<RateType>(
		(TYPES as string[]).includes(initialType) ? (initialType as RateType) : 'flat'
	);
	// svelte-ignore state_referenced_locally
	let rowsByType = $state<Record<RateType, Row[]>>({
		...structuredClone(DEFAULTS),
		...(rates.length ? { [rateType]: structuredClone(rates) } : {})
	});
	const rows = $derived(rowsByType[rateType]);
	const tiers = $derived(rateType === 'weight_bracket' || rateType === 'price_bracket');
	const byWeight = $derived(rateType === 'weight_bracket');

	function addRow() {
		rowsByType[rateType] = [...rows, { bound: '', amount: '' }];
	}
	function removeRow(i: number) {
		rowsByType[rateType] = rows.filter((_, j) => j !== i);
	}

	/** A typed bound as a number, or null when empty / not a number. */
	function boundValue(raw: string): number | null {
		const s = raw.trim().replace(/,/g, '');
		if (!s || !/^\d+(\.\d{1,2})?$/.test(s)) return null;
		return Number(s);
	}
	const fmt = (n: number) => (byWeight ? grams(n, locale) : formatMoney(Math.round(n * 100), locale));

	/** "0 – 1,000 g", "over 1,000 g – 3,000 g", "over 3,000 g". */
	function rangeLabel(i: number): string {
		const upper = boundValue(rows[i].bound);
		let lower: number | null = 0;
		for (let j = i - 1; j >= 0; j--) {
			const v = boundValue(rows[j].bound);
			if (v !== null) {
				lower = v;
				break;
			}
		}
		if (upper === null) {
			return i === rows.length - 1
				? lower
					? m.shop_shipadm_range_above({ from: fmt(lower) })
					: m.shop_shipadm_range_all()
				: m.shop_shipadm_range_missing();
		}
		if (lower !== null && upper <= lower) return m.shop_shipadm_range_overlap();
		return lower
			? m.shop_shipadm_range_between({ from: fmt(lower), to: fmt(upper) })
			: m.shop_shipadm_range_upto({ to: fmt(upper) });
	}

	/** The last tier has an upper bound: heavier / larger carts are not covered. */
	const openTop = $derived(tiers && rows.length > 0 && boundValue(rows[rows.length - 1].bound) !== null);
</script>

<Stack gap="section">
	<Card title={m.shop_shipadm_method_details()}>
		<Stack>
			<FormField label={m.shop_shipadm_method_name()} help={m.shop_shipadm_method_name_help()} error={errors.name} required>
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
			<SwitchRow
				name="active"
				checked={active}
				label={m.shop_shipadm_method_active()}
				description={m.shop_shipadm_method_active_help()}
			/>
		</Stack>
	</Card>

	<Card title={m.shop_shipadm_rates()} flush>
		<Section>
			<FormField label={m.shop_shipadm_rate_type()} help={rateTypeHelp(rateType)} error={errors.rateType}>
				{#snippet control(a)}
					<Select id={a.id} aria-describedby={a.describedBy} name="rateType" bind:value={rateType} width="medium">
						{#each TYPES as t (t)}
							<option value={t}>{rateTypeLabel(t)}</option>
						{/each}
					</Select>
				{/snippet}
			</FormField>
		</Section>

		<Section>
			{#if errors.rates}
				<p class="type-help ink-critical" role="alert">{errors.rates}</p>
			{/if}

			{#if rateType === 'flat'}
				<input type="hidden" name="rateBound" value="" />
				<FormField label={m.shop_shipadm_rate_amount()} help={m.shop_shipadm_rate_amount_help()} error={errors['rate.0.amount']}>
					{#snippet control(a)}
						<TextInput
							id={a.id}
							aria-describedby={a.describedBy}
							aria-invalid={a.invalid || undefined}
							name="rateAmount"
							inputmode="decimal"
							bind:value={rowsByType.flat[0].amount}
							placeholder="0.00"
							prefix="฿"
							width="short"
							class="tabular-nums"
						/>
					{/snippet}
				</FormField>
			{:else if rateType === 'free_over'}
				<input type="hidden" name="rateAmount" value="" />
				<FormField
					label={m.shop_shipadm_threshold()}
					help={m.shop_shipadm_threshold_help()}
					error={errors['rate.0.bound']}
				>
					{#snippet control(a)}
						<TextInput
							id={a.id}
							aria-describedby={a.describedBy}
							aria-invalid={a.invalid || undefined}
							name="rateBound"
							inputmode="decimal"
							bind:value={rowsByType.free_over[0].bound}
							placeholder="1000.00"
							prefix="฿"
							width="short"
							class="tabular-nums"
						/>
					{/snippet}
				</FormField>
			{:else}
				<div class="flex flex-col gap-2" role="group" aria-label={m.shop_shipadm_rates()}>
					<div class="type-help grid grid-cols-[1fr_1fr_2.75rem] gap-2 ink-subdued" aria-hidden="true">
						<span>{byWeight ? m.shop_shipadm_upto_grams() : m.shop_shipadm_upto_baht()}</span>
						<span>{m.shop_shipadm_rate_amount()}</span>
						<span></span>
					</div>
					{#each rows as _row, i (i)}
						{@const boundErr = errors[`rate.${i}.bound`]}
						{@const amountErr = errors[`rate.${i}.amount`]}
						<div class="flex flex-col gap-1" data-testid="rate-row">
							<div class="grid grid-cols-[1fr_1fr_2.75rem] items-center gap-2">
								<TextInput
									name="rateBound"
									aria-label={m.shop_shipadm_row_bound({ n: String(i + 1) })}
									aria-invalid={boundErr ? true : undefined}
									inputmode={byWeight ? 'numeric' : 'decimal'}
									bind:value={rowsByType[rateType][i].bound}
									placeholder={i === rows.length - 1 ? m.shop_shipadm_and_above() : ''}
									prefix={byWeight ? undefined : '฿'}
									suffix={byWeight ? m.shop_shipadm_unit_grams() : undefined}
									class="tabular-nums"
								/>
								<TextInput
									name="rateAmount"
									aria-label={m.shop_shipadm_row_amount({ n: String(i + 1) })}
									aria-invalid={amountErr ? true : undefined}
									inputmode="decimal"
									bind:value={rowsByType[rateType][i].amount}
									placeholder="0.00"
									prefix="฿"
									class="tabular-nums"
								/>
								<Button
									type="button"
									variant="ghost"
									size="icon"
									aria-label={m.shop_shipadm_remove_row({ n: String(i + 1) })}
									disabled={rows.length === 1}
									onclick={() => removeRow(i)}
								>
									<X class="h-4 w-4" aria-hidden="true" />
								</Button>
							</div>
							<p class="type-help ink-subdued">{rangeLabel(i)}</p>
							{#if boundErr}<p class="type-help ink-critical">{boundErr}</p>{/if}
							{#if amountErr}<p class="type-help ink-critical">{amountErr}</p>{/if}
						</div>
					{/each}
					<div>
						<Button type="button" variant="outline" onclick={addRow}>
							<Plus class="h-4 w-4" aria-hidden="true" />
							{m.shop_shipadm_add_row()}
						</Button>
					</div>
					{#if openTop}
						<p class="type-help ink-subdued" role="note">
							{byWeight ? m.shop_shipadm_open_top_weight() : m.shop_shipadm_open_top_price()}
						</p>
					{/if}
				</div>
			{/if}
		</Section>
	</Card>

	<Card title={m.shop_shipadm_conditions()} description={m.shop_shipadm_conditions_help()}>
		<div class="grid gap-[var(--admin-space-stack)] sm:grid-cols-2 [&>*]:min-w-0">
			<FormField label={m.shop_shipadm_min_weight()} error={errors.minWeight} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} aria-invalid={a.invalid || undefined} name="minWeight" inputmode="numeric" value={minWeight} suffix={m.shop_shipadm_unit_grams()} width="short" class="tabular-nums" />
				{/snippet}
			</FormField>
			<FormField label={m.shop_shipadm_max_weight()} error={errors.maxWeight} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} aria-invalid={a.invalid || undefined} name="maxWeight" inputmode="numeric" value={maxWeight} suffix={m.shop_shipadm_unit_grams()} width="short" class="tabular-nums" />
				{/snippet}
			</FormField>
			<FormField label={m.shop_shipadm_min_subtotal()} error={errors.minSubtotal} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} aria-invalid={a.invalid || undefined} name="minSubtotal" inputmode="decimal" value={minSubtotal} prefix="฿" width="short" class="tabular-nums" />
				{/snippet}
			</FormField>
			<FormField label={m.shop_shipadm_max_subtotal()} error={errors.maxSubtotal} optional>
				{#snippet control(a)}
					<TextInput id={a.id} aria-describedby={a.describedBy} aria-invalid={a.invalid || undefined} name="maxSubtotal" inputmode="decimal" value={maxSubtotal} prefix="฿" width="short" class="tabular-nums" />
				{/snippet}
			</FormField>
		</div>
	</Card>
</Stack>
