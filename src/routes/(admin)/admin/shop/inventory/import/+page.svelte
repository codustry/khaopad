<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { Download, FileUp } from '@lucide/svelte';
	import { Banner, Button, buttonVariants, Card, DataTable, Page, type Column } from '$lib/components/admin/kit';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { formatNumber } from '$lib/i18n/format';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { locationLabel } from '../labels';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const locale = getLocale();
	const n = (v: number) => formatNumber(v, locale);
	const inventoryHref = resolve('/(admin)/admin/shop/inventory');
	const exportHref = resolve('/(admin)/admin/shop/inventory/export.csv');

	let fileName = $state('');
	let busy = $state(false);

	const preview = $derived(form && 'step' in form && form.step === 'preview' ? form : null);
	const done = $derived(form && 'step' in form && form.step === 'done' ? form.result : null);
	const formError = $derived(form && 'error' in form ? form.error : null);

	type Row = NonNullable<typeof preview>['plan']['rows'][number];

	const app = $derived(data.stockOwner ?? 'Tonbab');
	const ERRORS: Record<string, () => string> = {
		no_file: m.shop_csv_err_no_file,
		empty: m.shop_csv_err_empty,
		no_sku_column: m.shop_csv_err_no_sku_column,
		no_on_hand_column: m.inv_import_err_no_on_hand,
		too_many_rows: m.shop_csv_err_too_many_rows,
		too_large: m.shop_csv_err_too_large,
		unavailable: m.admin_toast_error,
		sku_missing: m.shop_csv_row_sku_missing,
		duplicate_sku: m.shop_csv_row_duplicate_sku,
		unknown_sku: m.inv_row_unknown_sku,
		unknown_location: m.inv_row_unknown_location,
		bad_location: m.inv_err_bad_location,
		bad_qty: m.inv_row_bad_qty,
		bad_reorder: m.inv_row_bad_reorder,
		bad_value: m.inv_row_bad_reorder,
		reorder_conflict: m.inv_row_reorder_conflict,
		managed: () => m.inv_row_managed({ app }),
		not_found: m.inv_err_not_found,
		below_zero: m.inv_err_below_zero
	};
	const errorText = (code: string) => (ERRORS[code] ?? m.admin_toast_error)();
	const locationName = (id: string) => {
		const l = data.locations.find((x) => x.id === id);
		return l ? locationLabel(l) : id;
	};

	/** "5 · order 24", or the store line when no point is set. */
	const reorderText = (point: number | null, qty: number | null) =>
		`${point === null ? m.inv_reorder_default({ count: n(data.lowStockThreshold) }) : n(point)}${
			qty === null ? '' : ` · ${m.inv_reorder_qty_short({ count: n(qty) })}`
		}`;

	const KIND_LABEL: Record<Row['kind'], () => string> = {
		update: m.shop_csv_kind_update,
		unchanged: m.shop_csv_kind_unchanged,
		error: m.shop_csv_kind_error
	};
	const KIND_TONE: Record<Row['kind'], string> = {
		update: 'text-foreground',
		unchanged: 'text-muted-foreground',
		error: 'text-[color:var(--admin-critical-text)]'
	};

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
		{#if data.locations.length > 1}· {locationName(r.locationId)}{/if}
		<span class="sm:hidden">· {m.shop_csv_line({ line: String(r.line) })}</span>
	</span>
	{#if r.error}
		<span class="type-caption mt-1 block text-[color:var(--admin-critical-text)]">{errorText(r.error)}</span>
	{/if}
	{#if r.kind === 'update' && r.from !== null && r.to !== null && r.to !== r.from}
		<span class="type-caption mt-1 block">{m.inv_import_change({ from: n(r.from), to: n(r.to) })}</span>
	{/if}
	{#if r.kind === 'update' && r.reorder}
		<span class="type-caption mt-1 block">
			{m.inv_import_reorder_change({
				from: reorderText(r.reorder.fromPoint, r.reorder.fromQty),
				to: reorderText(r.reorder.toPoint, r.reorder.toQty)
			})}
		</span>
	{/if}
{/snippet}

{#snippet resultCell(r: Row)}
	<span class="type-body whitespace-nowrap font-medium {KIND_TONE[r.kind]}">{KIND_LABEL[r.kind]()}</span>
{/snippet}

<svelte:head>
	<title>{m.inv_import_title()} — {adminBrand()}</title>
</svelte:head>

<Page
	title={m.inv_import_title()}
	width="default"
	description={m.inv_import_desc()}
	backHref={inventoryHref}
	backLabel={m.inv_title()}
	secondaryActions={[{ label: m.shop_csv_download_current(), icon: Download, href: exportHref }]}
>
	<div class="space-y-[var(--admin-space-section)]">
		{#if data.stockOwner}
			<Banner tone="info">{m.inv_managed_banner({ app: data.stockOwner })}</Banner>
		{/if}
		{#if formError}
			<Banner tone="critical">{errorText(formError)}</Banner>
		{/if}

		{#if done}
			<Banner tone={done.failed.length ? 'attention' : 'success'}>
				{m.inv_import_done({ count: n(done.updated) })}
				{#if done.failed.length}
					<ul class="mt-2 list-disc space-y-1 pl-5">
						{#each done.failed as f (f.line)}
							<li>{m.shop_csv_failed_row({ line: String(f.line), sku: f.sku, message: errorText(f.error) })}</li>
						{/each}
					</ul>
				{/if}
			</Banner>
			<div class="flex flex-wrap gap-2">
				<Button href={inventoryHref}>{m.inv_import_back()}</Button>
			</div>
		{/if}

		{#if preview}
			<Card
				flush
				title={m.inv_import_preview_title()}
				description={m.inv_import_counts({
					update: n(preview.plan.counts.update),
					unchanged: n(preview.plan.counts.unchanged),
					error: n(preview.plan.counts.error)
				})}
			>
				<DataTable bare {columns} rows={preview.plan.rows} getKey={(r) => String(r.line)} caption={m.inv_import_preview_title()} />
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
				<Button type="submit" disabled={preview.plan.counts.update === 0 || busy}>
					{preview.plan.counts.update === 0
						? m.inv_import_nothing()
						: m.inv_import_apply({ count: n(preview.plan.counts.update) })}
				</Button>
			</form>
		{:else if !done}
			<Card title={m.inv_import_choose()} description={m.inv_import_desc()}>
				<ul class="type-body mb-4 list-disc space-y-1 pl-5">
					<li>{m.inv_import_help_columns()}</li>
					<li>{m.inv_import_help_sku()}</li>
					<li>{m.inv_import_help_count()}</li>
					<li>{m.inv_import_help_reorder()}</li>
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
						<span id="stock-csv-label" class="type-label block">{m.shop_csv_file()}</span>
						<div class="flex min-w-0 items-center gap-3">
							<label
								for="stock-csv"
								class={[
									buttonVariants({ variant: 'outline' }),
									'shrink-0 cursor-pointer has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50'
								]}
							>
								<FileUp aria-hidden="true" />
								{m.seo_redirects_choose_file()}
								<input
									id="stock-csv"
									name="file"
									type="file"
									accept=".csv,text/csv"
									required
									aria-labelledby="stock-csv-label"
									aria-describedby="stock-csv-name"
									class="sr-only"
									onchange={(e) => (fileName = e.currentTarget.files?.[0]?.name ?? '')}
								/>
							</label>
							<span id="stock-csv-name" class="type-body ink-subdued min-w-0 truncate" title={fileName || undefined}>
								{fileName || m.seo_redirects_no_file()}
							</span>
						</div>
					</div>
					<Button type="submit" disabled={busy}>{m.inv_import_preview_button()}</Button>
				</form>
			</Card>
		{/if}
	</div>
</Page>
