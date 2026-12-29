<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { Download, FileUp } from '@lucide/svelte';
	import {
		Banner,
		Button,
		buttonVariants,
		Card,
		DataTable,
		Page,
		type Column
	} from '$lib/components/admin/kit';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { formatMoney, formatNumber } from '$lib/i18n/format';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const locale = getLocale();
	const productsHref = resolve('/(admin)/admin/shop/products');
	const exportHref = resolve('/(admin)/admin/shop/products/export.csv');

	let fileName = $state('');
	let busy = $state(false);

	const preview = $derived(form && 'step' in form && form.step === 'preview' ? form : null);
	const done = $derived(form && 'step' in form && form.step === 'done' ? form.result : null);
	const formError = $derived(form && 'error' in form ? form.error : null);

	type Row = NonNullable<typeof preview>['plan']['rows'][number];
	type Change = Row['changes'][number];

	const ERRORS: Record<string, () => string> = {
		no_file: m.shop_csv_err_no_file,
		empty: m.shop_csv_err_empty,
		no_sku_column: m.shop_csv_err_no_sku_column,
		too_many_rows: m.shop_csv_err_too_many_rows,
		too_large: m.shop_csv_err_too_large,
		unavailable: m.admin_toast_error,
		sku_missing: m.shop_csv_row_sku_missing,
		bad_price: m.shop_csv_row_bad_price,
		bad_cost: m.shop_csv_row_bad_cost,
		bad_stock: m.shop_csv_row_bad_stock,
		duplicate_sku: m.shop_csv_row_duplicate_sku,
		new_needs_title: m.shop_csv_row_new_needs_title,
		new_needs_price: m.shop_csv_row_new_needs_price,
		title_not_ascii: m.shop_csv_row_title_not_ascii,
		handle_taken: m.shop_csv_row_handle_taken
	};
	const errorText = (code: string) => (ERRORS[code] ?? m.admin_toast_error)();

	const NOTES: Record<string, () => string> = {
		stock_owned: () => m.shop_csv_note_stock_owned({ app: preview?.plan.stockOwner ?? 'Tonbab' }),
		stock_untracked: m.shop_csv_note_stock_untracked,
		price_locked: m.shop_csv_note_price_locked,
		cost_locked: m.shop_csv_note_cost_locked,
		title_ignored: m.shop_csv_note_title_ignored
	};

	const money = (satang: number | null) => (satang === null ? '—' : formatMoney(satang, locale));
	function changeText(c: Change): string {
		if (c.field === 'stock') {
			return m.shop_csv_change_stock({
				from: c.from === null ? '—' : formatNumber(c.from, locale),
				to: formatNumber(c.to, locale)
			});
		}
		const args = { from: money(c.from), to: money(c.to) };
		return c.field === 'price' ? m.shop_csv_change_price(args) : m.shop_csv_change_cost(args);
	}

	const KIND_LABEL: Record<Row['kind'], () => string> = {
		create: m.shop_csv_kind_create,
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
		{ key: 'product', header: m.shop_csv_col_product(), cell: productCell, class: 'w-full max-w-0' },
		{ key: 'result', header: m.shop_csv_col_result(), cell: resultCell, mobile: 'end' }
	];
</script>

{#snippet lineCell(r: Row)}
	<span class="text-muted-foreground">{r.line}</span>
{/snippet}

{#snippet productCell(r: Row)}
	<span class="block truncate font-medium">{r.title || r.sku || '—'}</span>
	<span class="type-caption block truncate text-muted-foreground">
		{#if r.sku}{m.shop_csv_sku({ sku: r.sku })}{/if}
		<span class="sm:hidden">· {m.shop_csv_line({ line: String(r.line) })}</span>
	</span>
	{#if r.error}
		<span class="type-caption mt-1 block text-[color:var(--admin-critical-text)]">{errorText(r.error)}</span>
	{/if}
	{#each r.changes as c, i (i)}
		<span class="type-caption mt-1 block">{changeText(c)}</span>
	{/each}
	{#each r.notes as n (n)}
		<span class="type-caption mt-1 block text-[color:var(--admin-attention-text)]">{NOTES[n]()}</span>
	{/each}
{/snippet}

{#snippet resultCell(r: Row)}
	<span class="type-body whitespace-nowrap font-medium {KIND_TONE[r.kind]}">{KIND_LABEL[r.kind]()}</span>
{/snippet}

<svelte:head>
	<title>{m.shop_csv_import_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.shop_csv_import_title()}
	width="default"
	description={m.shop_csv_import_desc()}
	backHref={productsHref}
	backLabel={m.shop_admin_products()}
	secondaryActions={[{ label: m.shop_csv_download_current(), icon: Download, href: exportHref }]}
>
	<div class="space-y-[var(--admin-space-section)]">
		{#if data.stockOwner}
			<Banner tone="info">{m.shop_csv_stock_owned_banner({ app: data.stockOwner })}</Banner>
		{/if}
		{#if formError}
			<Banner tone="critical">{errorText(formError)}</Banner>
		{/if}

		{#if done}
			<Banner tone={done.failed.length ? 'attention' : 'success'}>
				{m.shop_csv_done({ created: String(done.created), updated: String(done.updated) })}
				{#if done.failed.length}
					<ul class="mt-2 list-disc space-y-1 pl-5">
						{#each done.failed as f (f.line)}
							<li>{m.shop_csv_failed_row({ line: String(f.line), sku: f.sku, message: f.message })}</li>
						{/each}
					</ul>
				{/if}
			</Banner>
			<div class="flex flex-wrap gap-2">
				<Button href={productsHref}>{m.shop_csv_back_to_products()}</Button>
			</div>
		{/if}

		{#if preview}
			<Card
				flush
				title={m.shop_csv_preview_title()}
				description={m.shop_csv_preview_counts({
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
			<Card title={m.shop_csv_choose_title()} description={m.shop_csv_help()}>
				<ul class="type-body mb-4 list-disc space-y-1 pl-5">
					<li>{m.shop_csv_help_match()}</li>
					<li>{m.shop_csv_help_new()}</li>
					<li>{m.shop_csv_help_blank()}</li>
					<li>{m.shop_csv_help_columns()}</li>
				</ul>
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
						<span id="product-csv-label" class="type-label block">{m.shop_csv_file()}</span>
						<div class="flex min-w-0 items-center gap-3">
							<label
								for="product-csv"
								class={[
									buttonVariants({ variant: 'outline' }),
									'shrink-0 cursor-pointer has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50'
								]}
							>
								<FileUp aria-hidden="true" />
								{m.seo_redirects_choose_file()}
								<input
									id="product-csv"
									name="file"
									type="file"
									accept=".csv,text/csv"
									required
									aria-labelledby="product-csv-label"
									aria-describedby="product-csv-name"
									class="sr-only"
									onchange={(e) => (fileName = e.currentTarget.files?.[0]?.name ?? '')}
								/>
							</label>
							<span id="product-csv-name" class="type-body ink-subdued min-w-0 truncate" title={fileName || undefined}>
								{fileName || m.seo_redirects_no_file()}
							</span>
						</div>
					</div>
					<Button type="submit" disabled={busy}>{m.shop_csv_preview_button()}</Button>
				</form>
			</Card>
		{/if}
	</div>
</Page>
