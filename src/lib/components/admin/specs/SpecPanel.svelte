<script lang="ts">
	/**
	 * Spec panel (#130, #194): one entity's typed attribute values.
	 *
	 * Scoped to the entity's effective family — every attribute the family
	 * declares is listed in the family's order, empty and required ones
	 * included, so an editor can see what is expected rather than guess
	 * keys from a list of every attribute. Values for attributes outside
	 * the family stay visible, and "add any attribute" is the escape hatch
	 * for an entity with no family.
	 *
	 * Lives OUTSIDE the host page's save form: each value posts its own
	 * action (`?/setSpecValue`, `?/removeSpecValue`, `?/setSpecFamily`), so
	 * the host route must implement those three.
	 *
	 * `owner` words the inherited family for where it comes from: a
	 * content type for registry entries, the store default for shop
	 * products (#194). A shop variant (#386) has no family picker — it
	 * follows its product — and lists the product's value, marked, for
	 * every spec it leaves unset.
	 */
	import * as m from '$lib/paraglide/messages';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { Trash2 } from '@lucide/svelte';
	import {
		Banner,
		Button,
		Card,
		CheckboxRow,
		FormField,
		Select,
		TextInput,
		Badge
	} from '$lib/components/admin/kit';
	import type { SpecPanelData, SpecAttributeView } from '$lib/server/content/attributes/panel';

	type ValueRow = SpecPanelData['slots'][number]['values'][number];

	let {
		spec,
		supportedLocales,
		specError = null,
		specSuccess = null,
		owner = 'entry'
	}: {
		spec: SpecPanelData;
		supportedLocales: string[];
		specError?: string | null;
		specSuccess?: string | null;
		owner?: 'entry' | 'shop_product' | 'shop_variant';
	} = $props();

	const isProduct = $derived(owner === 'shop_product');
	const isVariant = $derived(owner === 'shop_variant');

	let submitting = $state(false);
	/** Which declared attribute has its editor open. */
	let editing = $state<string | null>(null);
	let showAll = $state(false);
	let pickedKey = $state('');
	const picked = $derived(spec.attributes.find((a) => a.key === pickedKey));
	const noFamily = $derived(spec.familyKey === null);

	const submitEnhance = () => {
		submitting = true;
		return async ({ update }: { update: () => Promise<void> }) => {
			await update();
			submitting = false;
			editing = null;
		};
	};

	function formatValue(v: ValueRow): string {
		if (v.dataType === 'boolean') return v.displayValue === true ? m.admin_reg_yes() : m.admin_reg_no();
		if (Array.isArray(v.displayValue)) return v.displayValue.join(', ');
		const base = v.displayValue === null ? '—' : String(v.displayValue);
		const range = v.displayValueMax === null ? base : `${base}–${v.displayValueMax}`;
		return v.unit ? `${range} ${v.unit}` : range;
	}

	/** Button wording: edit an own value, override the product's, or set one. */
	function slotAction(slot: SpecPanelData['slots'][number]): string {
		if (slot.values.length) return m.cms_edit();
		if (slot.inherited.length) return m.admin_reg_spec_override();
		return m.admin_reg_spec_set();
	}

	/** The unqualified, non-localized value pre-fills the editor. */
	function primary(values: ValueRow[]): ValueRow | undefined {
		return values.find((v) => v.qualifier === null && v.locale === null) ?? values[0];
	}
</script>

<!-- #386: the product's values a variant falls back to. Read-only here. -->
{#snippet inheritedList(values: ValueRow[])}
	{#each values as v (`${v.attributeKey}|${v.qualifier ?? ''}|${v.locale ?? ''}`)}
		<div class="type-body ink-subdued flex min-h-8 items-center gap-2" data-spec-inherited={v.attributeKey}>
			<span class="min-w-0 flex-1 break-words tabular-nums">{formatValue(v)}</span>
			{#if v.qualifier}
				<span class="type-caption rounded border border-border bg-muted px-1.5 py-0.5" title={m.admin_reg_qualifier()}>
					{v.qualifier}
				</span>
			{/if}
			{#if v.locale}
				<span class="type-caption rounded border border-border bg-muted px-1.5 py-0.5" title={m.admin_reg_locale()}>
					{v.locale}
				</span>
			{/if}
			<Badge status="inherited" label={m.admin_reg_spec_from_product()} tone="neutral" />
		</div>
	{/each}
{/snippet}

{#snippet valueList(values: ValueRow[])}
	{#each values as v (`${v.attributeKey}|${v.qualifier ?? ''}|${v.locale ?? ''}`)}
		<div class="type-body flex items-center gap-2">
			<span class="min-w-0 flex-1 break-words tabular-nums">{formatValue(v)}</span>
			{#if v.qualifier}
				<span class="type-caption ink-subdued rounded border border-border bg-muted px-1.5 py-0.5" title={m.admin_reg_qualifier()}>
					{v.qualifier}
				</span>
			{/if}
			{#if v.locale}
				<span class="type-caption ink-subdued rounded border border-border bg-muted px-1.5 py-0.5" title={m.admin_reg_locale()}>
					{v.locale}
				</span>
			{/if}
			<form method="POST" action="?/removeSpecValue" use:enhance={submitEnhance}>
				<input type="hidden" name="attributeKey" value={v.attributeKey} />
				<input type="hidden" name="qualifier" value={v.qualifier ?? ''} />
				<input type="hidden" name="locale" value={v.locale ?? ''} />
				<Button
					type="submit"
					variant="ghost"
					size="icon-sm"
					disabled={submitting}
					aria-label={m.admin_reg_remove_value({ name: v.attributeKey })}
				>
					<Trash2 class="h-3.5 w-3.5" />
				</Button>
			</form>
		</div>
	{/each}
{/snippet}

<!-- Type-switched inputs for one attribute, pre-filled from `current`. -->
{#snippet valueInputs(attr: SpecAttributeView, current: ValueRow | undefined, idBase: string)}
	<div class="flex flex-wrap items-end gap-3">
		{#if attr.dataType === 'number' || attr.dataType === 'measurement'}
			<FormField label={m.admin_reg_value()} required id="{idBase}-value">
				{#snippet control(a)}
					<TextInput
						id={a.id}
						name="value"
						type="number"
						step="any"
						required
						width="short"
						inputmode="decimal"
						value={typeof current?.displayValue === 'number' ? String(current.displayValue) : ''}
					/>
				{/snippet}
			</FormField>
			<FormField label={m.admin_reg_max()} optional id="{idBase}-max">
				{#snippet control(a)}
					<TextInput
						id={a.id}
						name="max"
						type="number"
						step="any"
						width="short"
						inputmode="decimal"
						value={current?.displayValueMax != null ? String(current.displayValueMax) : ''}
					/>
				{/snippet}
			</FormField>
			{#if attr.dataType === 'measurement' && attr.measureFamily}
				{@const units = spec.unitsByFamily[attr.measureFamily] ?? []}
				{@const chosen = current?.unit ?? attr.standardUnit}
				<FormField
					label={m.admin_reg_unit()}
					required
					id="{idBase}-unit"
					help={attr.standardUnit ? m.admin_reg_spec_stored_as({ unit: attr.standardUnit }) : undefined}
				>
					{#snippet control(a)}
						<Select id={a.id} aria-describedby={a.describedBy} name="unit" required width="short">
							{#each units as unit (unit)}
								<option value={unit} selected={unit === chosen}>{unit}</option>
							{/each}
						</Select>
					{/snippet}
				</FormField>
			{/if}
		{:else if attr.dataType === 'select'}
			<FormField label={m.admin_reg_option()} required id="{idBase}-option">
				{#snippet control(a)}
					<Select id={a.id} name="option" required width="medium">
						{#each attr.options as option (option)}
							<option value={option} selected={current?.displayValue === option}>{option}</option>
						{/each}
					</Select>
				{/snippet}
			</FormField>
		{:else if attr.dataType === 'multiselect'}
			{@const chosen = Array.isArray(current?.displayValue) ? current.displayValue : []}
			<fieldset class="w-full">
				<legend class="type-label">{m.admin_reg_options()}</legend>
				{#each attr.options as option (option)}
					<CheckboxRow name="options" value={option} label={option} checked={chosen.includes(option)} />
				{/each}
			</fieldset>
		{:else if attr.dataType === 'boolean'}
			<input type="hidden" name="bool" value="false" />
			<CheckboxRow name="bool" value="true" label={m.admin_reg_yes()} checked={current?.displayValue === true} />
		{:else if attr.dataType === 'text'}
			<FormField label={m.admin_field_type_text()} required class="min-w-48 flex-1" id="{idBase}-text">
				{#snippet control(a)}
					<TextInput
						id={a.id}
						name="text"
						required
						value={typeof current?.displayValue === 'string' ? current.displayValue : ''}
					/>
				{/snippet}
			</FormField>
			<FormField label={m.admin_reg_locale()} id="{idBase}-locale">
				{#snippet control(a)}
					<Select id={a.id} name="locale" width="short">
						<option value="">{m.admin_reg_none()}</option>
						{#each supportedLocales as locale (locale)}
							<option value={locale} selected={current?.locale === locale}>{locale}</option>
						{/each}
					</Select>
				{/snippet}
			</FormField>
		{/if}

		<FormField label={m.admin_reg_qualifier()} optional id="{idBase}-qualifier">
			{#snippet control(a)}
				<TextInput
					id={a.id}
					name="qualifier"
					placeholder={m.admin_reg_qualifier_placeholder()}
					list={attr.qualifiers.length > 0 ? `${idBase}-qualifiers` : undefined}
					width="short"
					value={current?.qualifier ?? ''}
				/>
			{/snippet}
		</FormField>
		{#if attr.qualifiers.length > 0}
			<datalist id="{idBase}-qualifiers">
				{#each attr.qualifiers as q (q)}
					<option value={q}></option>
				{/each}
			</datalist>
		{/if}
	</div>
{/snippet}

<Card title={m.admin_reg_specifications()} id="specifications">
	<div class="space-y-[var(--admin-space-stack)]">
		{#if specError}
			<Banner tone="critical">{specError}</Banner>
		{/if}
		{#if specSuccess}
			<Banner tone="success">{specSuccess}</Banner>
		{/if}

		{#if isVariant}
			<p class="type-help ink-subdued">{m.admin_reg_spec_variant_help()}</p>
			<p class="type-body">
				{spec.familyLabel
					? m.admin_reg_spec_variant_family({ family: spec.familyLabel })
					: m.admin_reg_spec_variant_family_none()}
			</p>
		{/if}

		<!-- ── Family: inherited from the content type, or overridden here ── -->
		{#if spec.families.length > 0 && !isVariant}
			<form
				method="POST"
				action="?/setSpecFamily"
				use:enhance={submitEnhance}
				class="space-y-3"
			>
				<FormField
					label={m.admin_reg_spec_family()}
					id="spec-family"
					help={spec.source === 'entity'
						? isProduct
							? m.admin_reg_spec_family_from_product()
							: m.admin_reg_spec_family_from_entry()
						: spec.source === 'declared'
							? isProduct
								? m.admin_reg_spec_family_from_shop()
								: m.admin_reg_spec_family_from_type()
							: isProduct
								? m.admin_reg_spec_family_unset_product()
								: m.admin_reg_spec_family_unset()}
				>
					{#snippet control(a)}
						<Select id={a.id} aria-describedby={a.describedBy} name="familyKey" width="medium">
							<option value="" selected={spec.overrideKey === null}>
								{#if spec.declaredFamilyKey}
									{@const family =
										spec.families.find((f) => f.key === spec.declaredFamilyKey)?.label ?? spec.declaredFamilyKey}
									{isProduct
										? m.admin_reg_spec_family_inherit_shop({ family })
										: m.admin_reg_spec_family_inherit({ family })}
								{:else}
									{m.admin_reg_spec_family_none()}
								{/if}
							</option>
							{#each spec.families as f (f.key)}
								<option value={f.key} selected={spec.overrideKey === f.key}>{f.label}</option>
							{/each}
						</Select>
					{/snippet}
				</FormField>
				<div>
					<Button type="submit" variant="outline" disabled={submitting}>
						{m.admin_reg_spec_family_apply()}
					</Button>
				</div>
			</form>
		{/if}

		{#if spec.attributes.length === 0}
			<p class="type-body ink-subdued">
				{m.admin_reg_no_attributes_before()}
				<a href={resolve('/(admin)/admin/specs')} class="underline underline-offset-2">{m.admin_reg_specs_link()}</a>
				{m.admin_reg_no_attributes_after()}
			</p>
		{:else}
			{#if spec.missingRequired.length > 0}
				<Banner tone="attention">
					{m.admin_reg_spec_missing_required({ count: String(spec.missingRequired.length) })}
				</Banner>
			{/if}

			<!-- ── Declared attributes, in family order, empty ones included ── -->
			{#if !noFamily}
				{#if spec.slots.length === 0}
					<p class="type-body ink-subdued">{m.admin_reg_spec_family_empty()}</p>
				{:else}
					<ul class="divide-y divide-border border-y border-border" aria-label={spec.familyLabel ?? undefined}>
						{#each spec.slots as slot (slot.key)}
							<li class="space-y-2 py-3" data-spec-slot={slot.key}>
								<div class="flex items-start gap-2">
									<div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 pt-2.5 md:pt-1">
										<span class="type-label">{slot.label}</span>
										{#if slot.label !== slot.key}
											<code class="type-caption ink-subdued break-all font-mono">{slot.key}</code>
										{/if}
										{#if slot.required}
											<Badge
												status="required"
												label={m.admin_reg_spec_required()}
												tone={slot.values.length === 0 && slot.inherited.length === 0 ? 'warning' : 'neutral'}
											/>
										{/if}
									</div>
									{#if editing !== slot.key}
										<Button
											variant="outline"
											size="sm"
											class="shrink-0"
											onclick={() => (editing = slot.key)}
											aria-label={`${slotAction(slot)} — ${slot.label}`}
										>
											{slotAction(slot)}
										</Button>
									{/if}
								</div>

								{#if slot.values.length === 0 && slot.inherited.length === 0}
									<p class="type-body ink-subdued">{m.admin_reg_spec_not_set()}</p>
								{:else}
									{@render valueList(slot.values)}
									{@render inheritedList(slot.inherited)}
								{/if}

								{#if editing === slot.key}
									<form
										method="POST"
										action="?/setSpecValue"
										use:enhance={submitEnhance}
										class="space-y-3 rounded-lg border border-border p-3"
									>
										<input type="hidden" name="attributeKey" value={slot.key} />
										{@render valueInputs(slot, primary(slot.values) ?? primary(slot.inherited), `spec-${slot.key}`)}
										<div class="flex flex-wrap justify-end gap-2">
											<Button type="button" variant="ghost" onclick={() => (editing = null)}>
												{m.cms_cancel()}
											</Button>
											<Button type="submit" disabled={submitting}>
												{submitting ? m.cms_saving() : m.admin_reg_spec_save_value()}
											</Button>
										</div>
									</form>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			{/if}

			<!-- ── Values outside the family (every value, with no family) ── -->
			{#if spec.otherValues.length > 0}
				<div class="space-y-1">
					{#if !noFamily}
						<p class="type-subheading">{m.admin_reg_spec_outside()}</p>
						<p class="type-help ink-subdued">{m.admin_reg_spec_outside_help()}</p>
					{/if}
					<ul class="divide-y divide-border">
						{#each spec.otherValues as group (group.key)}
							<li class="space-y-1 py-2">
								<p class="type-label">{group.label}</p>
								{@render valueList(group.values)}
								{@render inheritedList(group.inherited)}
							</li>
						{/each}
					</ul>
				</div>
			{:else if noFamily}
				<p class="type-body ink-subdued">{m.admin_reg_no_values()}</p>
			{/if}

			<!-- ── Any attribute: always open with no family; an escape hatch otherwise ── -->
			{#if !noFamily && !showAll}
				<div>
					<Button variant="outline" onclick={() => (showAll = true)}>{m.admin_reg_spec_show_all()}</Button>
				</div>
			{:else}
				<form
					method="POST"
					action="?/setSpecValue"
					use:enhance={() => {
						submitting = true;
						return async ({ update }) => {
							await update();
							submitting = false;
						};
					}}
					class="space-y-[var(--admin-space-stack)] border-t border-border pt-[var(--admin-space-stack)]"
				>
					<FormField label={m.admin_reg_attribute()} id="spec-any-attribute">
						{#snippet control(a)}
							<TextInput
								id={a.id}
								aria-describedby={a.describedBy}
								name="attributeKey"
								list="spec-attribute-options"
								bind:value={pickedKey}
								placeholder={m.admin_reg_attribute_search()}
								autocomplete="off"
							/>
						{/snippet}
					</FormField>
					<datalist id="spec-attribute-options">
						{#each spec.attributes as a (a.key)}
							<option value={a.key}>{a.label === a.key ? a.dataType : a.label}</option>
						{/each}
					</datalist>

					{#if picked}
						{@render valueInputs(picked, undefined, 'spec-any')}
						<div class="flex flex-wrap justify-end gap-2">
							{#if !noFamily}
								<Button type="button" variant="ghost" onclick={() => (showAll = false)}>
									{m.cms_cancel()}
								</Button>
							{/if}
							<Button type="submit" variant="outline" disabled={submitting}>
								{submitting ? m.cms_saving() : m.admin_reg_add_value()}
							</Button>
						</div>
					{:else if pickedKey.trim()}
						<p class="type-help ink-subdued">{m.admin_reg_no_attribute({ name: pickedKey })}</p>
					{:else if !noFamily}
						<div>
							<Button type="button" variant="ghost" onclick={() => (showAll = false)}>{m.cms_cancel()}</Button>
						</div>
					{/if}
				</form>
			{/if}
		{/if}
	</div>
</Card>
