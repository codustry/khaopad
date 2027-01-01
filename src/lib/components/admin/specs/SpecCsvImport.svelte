<script lang="ts">
	/**
	 * Spec values import, shared by shop products (#194) and registry
	 * entries (#386): choose a CSV → read-only preview → import. Same two
	 * steps and layout as the products import (#365). The host page owns
	 * the kit <Page> and <title>, and passes the words and links that
	 * differ; the rows, errors and preview are the same.
	 */
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { FileUp } from '@lucide/svelte';
	import { Banner, Button, buttonVariants, Card, DataTable, type Column } from '$lib/components/admin/kit';
	import * as m from '$lib/paraglide/messages';
	import type { SpecImportPlan, SpecApplyResult } from '$lib/server/shop/spec-csv';

	type PublicPlan = Omit<SpecImportPlan, 'rows'> & {
		rows: Omit<SpecImportPlan['rows'][number], 'productId' | 'input'>[];
	};
	type FormResult =
		| { step: 'preview'; csv: string; plan: PublicPlan }
		| { step: 'done'; result: SpecApplyResult }
		| { error: string }
		| null
		| undefined;

	let {
		data,
		form,
		backHref,
		backLabel,
		valueColumn,
		helpMatch,
		doneText
	}: {
		data: { header: string; maxRows: number; attributeCount: number };
		form: FormResult;
		backHref: string;
		backLabel: string;
		/** Header of the row column: "Product and value", "Entry and value". */
		valueColumn: string;
		/** How rows are matched, as one help line. */
		helpMatch: string;
		doneText: (r: SpecApplyResult) => string;
	} = $props();

	const specsHref = resolve('/(admin)/admin/specs');

	let fileName = $state('');
	let busy = $state(false);

	const preview = $derived(form && 'step' in form && form.step === 'preview' ? form : null);
	const done = $derived(form && 'step' in form && form.step === 'done' ? form.result : null);
	const formError = $derived(form && 'error' in form ? form.error : null);

	type Row = NonNullable<typeof preview>['plan']['rows'][number];

	const ERRORS: Record<string, () => string> = {
		no_file: m.shop_csv_err_no_file,
		empty: m.shop_csv_err_empty,
		too_large: m.shop_csv_err_too_large,
		too_many_rows: () => m.shop_spec_csv_err_too_many_rows({ max: String(data.maxRows) }),
		no_match_column: m.shop_spec_csv_err_no_match_column,
		no_attribute_column: m.shop_spec_csv_err_no_attribute_column,
		unavailable: m.admin_toast_error,
		no_key: m.shop_spec_csv_row_no_key,
		product_not_found: m.shop_spec_csv_row_product_not_found,
		entry_not_found: m.admin_spec_csv_row_entry_not_found,
		key_conflict: m.shop_spec_csv_row_key_conflict,
		unknown_attribute: m.shop_spec_csv_row_unknown_attribute,
		unknown_family: m.shop_spec_csv_row_unknown_family,
		duplicate: m.shop_spec_csv_row_duplicate,
		bad_value: m.shop_spec_csv_row_bad_value
	};
	const errorText = (code: string) => (ERRORS[code] ?? m.admin_toast_error)();

	const KIND_LABEL: Record<Row['kind'], () => string> = {
		create: m.shop_spec_csv_kind_create,
		update: m.shop_csv_kind_update,
		unchanged: m.shop_csv_kind_unchanged,
		error: m.shop_csv_kind_error
	};
	const KIND_TONE: Record<Row['kind'], string> = {
		create: 'text-[color:var(--admin-success-text)]',
		update: 'text-foreground',
		unchanged: 'text-muted-foreground',
		error: 'text-[color:var(--admin-critical-text)]'
	};

	const writes = $derived(preview ? preview.plan.counts.create + preview.plan.counts.update : 0);

	const columns: Column<Row>[] = [
		{ key: 'line', header: m.shop_csv_col_line(), cell: lineCell, numeric: true, mobile: 'hidden' },
		{ key: 'product', header: valueColumn, cell: valueCell, class: 'w-full max-w-0' },
		{ key: 'result', header: m.shop_csv_col_result(), cell: resultCell, mobile: 'end' }
	];
</script>

{#snippet lineCell(r: Row)}
	<span class="text-muted-foreground">{r.line}</span>
{/snippet}

{#snippet valueCell(r: Row)}
	<span class="block truncate font-medium">{r.productTitle ?? r.ref ?? '—'}</span>
	<span class="type-caption block truncate text-muted-foreground">
		{r.ref}{#if r.attribute}
			· {r.attributeLabel ?? r.attribute}{#if r.qualifier}&nbsp;({r.qualifier}){/if}{#if r.locale}&nbsp;[{r.locale}]{/if}
		{/if}
		<span class="sm:hidden">· {m.shop_csv_line({ line: String(r.line) })}</span>
	</span>
	{#if r.error}
		<span class="type-caption mt-1 block text-[color:var(--admin-critical-text)]">
			{errorText(r.error)}{#if r.message}: {r.message}{/if}
		</span>
	{/if}
	{#if r.family}
		<span class="type-caption mt-1 block">
			{m.shop_spec_csv_change_family({ from: r.family.from ?? '—', to: r.family.to })}
		</span>
	{/if}
	{#if r.to !== null && !r.error}
		<span class="type-caption mt-1 block break-words">
			{r.from === null ? m.shop_spec_csv_new_value({ to: r.to }) : m.shop_spec_csv_change({ from: r.from, to: r.to })}
		</span>
	{:else if r.attribute && !r.error && r.to === null}
		<span class="type-caption mt-1 block text-muted-foreground">{m.shop_spec_csv_blank_kept()}</span>
	{/if}
{/snippet}

{#snippet resultCell(r: Row)}
	<span class="type-body whitespace-nowrap font-medium {KIND_TONE[r.kind]}">{KIND_LABEL[r.kind]()}</span>
{/snippet}

<div class="space-y-[var(--admin-space-section)]">
	{#if data.attributeCount === 0}
		<Banner tone="attention">
			{m.shop_spec_csv_no_attributes()}
			{#snippet action()}
				<Button variant="outline" href={specsHref}>{m.admin_reg_specs_link()}</Button>
			{/snippet}
		</Banner>
	{/if}
	{#if formError}
		<Banner tone="critical">{errorText(formError)}</Banner>
	{/if}

	{#if done}
		<Banner tone={done.failed.length ? 'attention' : 'success'}>
			{doneText(done)}
			{#if done.failed.length}
				<ul class="mt-2 list-disc space-y-1 pl-5">
					{#each done.failed as f (f.line)}
						<li>{m.shop_csv_failed_row({ line: String(f.line), sku: f.ref, message: f.message })}</li>
					{/each}
				</ul>
			{/if}
		</Banner>
		<div class="flex flex-wrap gap-2">
			<Button href={backHref}>{backLabel}</Button>
			<Button variant="outline" href="?">{m.shop_csv_start_over()}</Button>
		</div>
	{/if}

	{#if preview}
		<Card
			flush
			title={m.shop_csv_preview_title()}
			description={m.shop_spec_csv_preview_counts({
				create: String(preview.plan.counts.create),
				update: String(preview.plan.counts.update),
				unchanged: String(preview.plan.counts.unchanged),
				error: String(preview.plan.counts.error)
			})}
		>
			<DataTable
				bare
				{columns}
				rows={preview.plan.rows}
				getKey={(r) => String(r.line)}
				caption={m.shop_csv_preview_title()}
			/>
		</Card>
		<form
			method="POST"
			action="?/apply"
			use:enhance={() => {
				busy = true;
				return async ({ update }) => {
					await update();
					busy = false;
				};
			}}
			class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"
		>
			<textarea name="csv" hidden readonly>{preview.csv}</textarea>
			<Button variant="outline" href="?">{m.shop_csv_start_over()}</Button>
			<Button type="submit" disabled={writes === 0 || busy}>
				{writes === 0 ? m.shop_csv_nothing_to_import() : m.shop_csv_apply({ count: String(writes) })}
			</Button>
		</form>
	{:else if !done}
		<Card title={m.shop_csv_choose_title()} description={m.shop_spec_csv_help()}>
			<ul class="type-body mb-4 list-disc space-y-1 pl-5">
				<li>{m.shop_spec_csv_help_rows()}</li>
				<li>{helpMatch}</li>
				<li>{m.shop_spec_csv_help_values()}</li>
				<li>{m.shop_spec_csv_help_blank()}</li>
			</ul>
			<p class="type-help ink-subdued mb-4">
				{m.shop_spec_csv_help_columns()}
				<code class="break-all font-mono">{data.header}</code>
			</p>
			<form
				method="POST"
				action="?/preview"
				enctype="multipart/form-data"
				use:enhance={() => {
					busy = true;
					return async ({ update }) => {
						await update();
						busy = false;
					};
				}}
				class="flex flex-col gap-3 sm:flex-row sm:items-end"
			>
				<div class="min-w-0 flex-1 space-y-2">
					<span id="spec-csv-label" class="type-label block">{m.shop_csv_file()}</span>
					<div class="flex min-w-0 items-center gap-3">
						<label
							for="spec-csv"
							class={[
								buttonVariants({ variant: 'outline' }),
								'shrink-0 cursor-pointer has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50'
							]}
						>
							<FileUp aria-hidden="true" />
							{m.seo_redirects_choose_file()}
							<input
								id="spec-csv"
								name="file"
								type="file"
								accept=".csv,text/csv"
								required
								aria-labelledby="spec-csv-label"
								aria-describedby="spec-csv-name"
								class="sr-only"
								onchange={(e) => (fileName = e.currentTarget.files?.[0]?.name ?? '')}
							/>
						</label>
						<span id="spec-csv-name" class="type-body ink-subdued min-w-0 truncate" title={fileName || undefined}>
							{fileName || m.seo_redirects_no_file()}
						</span>
					</div>
				</div>
				<Button type="submit" disabled={busy}>{m.shop_csv_preview_button()}</Button>
			</form>
		</Card>
	{/if}
</div>
