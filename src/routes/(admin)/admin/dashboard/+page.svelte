<script lang="ts">
	/**
	 * The admin dashboard.
	 *
	 * ## The ordering principle
	 *
	 * Act first, context second, reference last. The page is three bands:
	 *
	 *   1. NEEDS YOU  — work items. Drafts, the scheduled queue, and the
	 *                   searches that returned nothing (each one a brief
	 *                   for an article that does not exist yet).
	 *   2. REACH      — is the site growing? Views with a direction of
	 *                   travel, the daily trend, and the articles that
	 *                   produced it.
	 *   3. REFERENCE  — translation coverage when it is incomplete, and
	 *                   the audit feed. Neither is news; both are useful
	 *                   to look up.
	 *
	 * ## What was removed, and why
	 *
	 * The previous version showed six equal-weight counters. `Articles`
	 * was printed twice (as the headline's sub-line AND its own tile);
	 * `Media Files` and `Users` drive no decision from a dashboard and
	 * live on their own pages; and `Published` was the page's biggest
	 * number despite being a stock that only moves when you move it —
	 * it cannot be news. Total views, the one number an operator
	 * actually checks, was absent entirely.
	 *
	 * The test each surviving number has to pass: what would an operator
	 * DO differently on seeing it change?
	 */
	import { resolve } from '$app/paths';
	import * as m from '$lib/paraglide/messages';
	import { variantLabel } from '$lib/shop/variant-label';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { getLocale } from '$lib/paraglide/runtime';
	import { Badge } from '$lib/components/ui';
	import { CircleCheck, ClipboardList, ShoppingCart } from '@lucide/svelte';
	import { TrendChart, Sparkline } from '$lib/components/admin';
	import { Badge as StatusBadge, Banner, Card, EmptyState, LinkAction, List, ListRow, Page, Stack, StatCard, Button } from '$lib/components/admin/kit';
	import { formatMoney, formatNumber, formatRelativeTime } from '$lib/i18n/format';
	import { auditEntityLabel, auditVerbLabel } from '$lib/admin/audit-label';
	import SiteTypeCard from '$lib/components/admin/SiteTypeCard.svelte';
	import StoreNextActions from '$lib/components/admin/StoreNextActions.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const money = (satang: number) => formatMoney(satang, getLocale());

	/** Settings → Features changes the site type; admins only (canManageSettings). */
	const canChangeSiteType = $derived(data.user?.role === 'admin' || data.user?.role === 'super_admin');

	const stats = $derived(data.stats);
	const drafts = $derived(data.drafts);
	const scheduled = $derived(data.scheduled);
	const coverage = $derived(data.coverage);
	const activity = $derived(data.activity);

	/**
	 * A brand-new site gets a single instruction, not 8 empty panels. The
	 * loader decides (#364): no articles and no published pages, and for a
	 * store no products and no orders, so a shop without a blog still sees
	 * its sales.
	 */
	const isFreshInstall = $derived(data.fresh);
	const isStore = $derived(data.siteType === 'store');

	// ── Reach ────────────────────────────────────────────────
	const views = $derived(data.viewsCompared);
	const hasViews = $derived((views?.current ?? 0) > 0);

	/**
	 * Percentage change vs the previous 30 days, or `null` when there is
	 * no basis for one. The loader already reports `previous: null` for a
	 * window with no data, because "+100% on zero" is not a fact.
	 */
	const viewsDelta = $derived.by(() => {
		if (!views || views.previous === null || views.previous === 0) return null;
		return Math.round(((views.current - views.previous) / views.previous) * 100);
	});

	const deltaTone = $derived(
		viewsDelta === null ? 'neutral' : viewsDelta > 0 ? 'good' : viewsDelta < 0 ? 'warn' : 'neutral'
	);

	/** Locale-aware thousands separators; `964` reads worse as `964` at 4+ digits. */
	function num(n: number): string {
		return formatNumber(n, getLocale());
	}

	const relativeTime = (iso: string | null) => formatRelativeTime(iso, getLocale());

	/** Map an audit action verb to a Badge variant. */
	function actionVariant(action: string): 'default' | 'secondary' | 'destructive' | 'outline' {
		const verb = action.split('.').pop() ?? '';
		if (/^(create|accept|publish)/.test(verb)) return 'default';
		if (/^(delete|revoke|unpublish)/.test(verb)) return 'destructive';
		return 'secondary';
	}

	/** Best-effort label for an audit row. */
	function entityLabel(row: (typeof activity)[number]): string {
		const md = row.metadata;
		if (md && typeof md === 'object' && 'title' in md && typeof md.title === 'string') {
			return md.title;
		}
		if (md && typeof md === 'object' && 'slug' in md && typeof md.slug === 'string') {
			return md.slug;
		}
		if (md && typeof md === 'object' && 'code' in md && typeof md.code === 'string' && md.code) {
			return `${auditEntityLabel(row.entityType)} ${md.code}`;
		}
		return auditEntityLabel(row.entityType);
	}

	function pct(part: number, total: number): number {
		if (total === 0) return 0;
		return Math.round((part / total) * 100);
	}

	/**
	 * Coverage is shown only when a locale is BEHIND. At 100% it is a
	 * congratulation, not information, and a permanently-green bar
	 * teaches the eye to skip that region of the page.
	 */
	// ── Needs you: only the lists with something in them ──────
	const needsDrafts = $derived(drafts.length > 0);
	const needsScheduled = $derived(scheduled.length > 0);
	const needsGaps = $derived(data.noResultTerms.length > 0);
	const needsCount = $derived(
		Number(needsDrafts) + Number(needsScheduled) + Number(needsGaps)
	);
	/** Literal classes so Tailwind sees them: one column per non-empty list. */
	const needsCols = $derived(
		needsCount >= 3 ? 'lg:grid-cols-3' : needsCount === 2 ? 'lg:grid-cols-2' : ''
	);

	// ── Store Home (#363): next actions lead the band on a store ──
	const home = $derived(data.shop?.home ?? null);
	const storeActions = $derived(home?.actions ?? []);
	const providerName = (p: string) => (p === 'stripe' ? 'Stripe' : p === 'beam' ? 'Beam' : p);
	const paymentMethods = $derived(
		home
			? [
					{ key: 'promptpayQr', label: m.shop_home_pm_promptpay_qr(), on: home.payments.methods.promptpayQr },
					{ key: 'card', label: m.shop_home_pm_card(), on: home.payments.methods.card },
					{ key: 'promptpayDirect', label: m.shop_home_pm_promptpay_direct(), on: home.payments.methods.promptpayDirect },
					{ key: 'cod', label: m.shop_home_pm_cod(), on: home.payments.methods.cod }
				]
			: []
	);

	const coverageIncomplete = $derived(
		coverage.total > 0 && (coverage.en < coverage.total || coverage.th < coverage.total)
	);
</script>

<svelte:head>
	<title>{m.cms_dashboard()} — {adminBrand()}</title>
</svelte:head>

<!--
	Admin kit: every card is the kit Card (16px title, 13px description),
	every list a List of ListRows (body-size title, 13px meta), every
	"View all" a LinkAction, every number a StatCard. Band headings are
	help-sized labels, not 12px uppercase.
-->
{#snippet band(title: string)}
	<h2 class="type-help type-medium ink-subdued">{title}</h2>
{/snippet}

{#snippet siteType(cls: string)}
	<!-- #366: chosen at setup, so one compact line; "Change type" opens
	     the choice in place instead of looping through Settings. -->
	<SiteTypeCard
		enabledPlugins={data.enabledPlugins}
		action={canChangeSiteType ? '?/siteType' : null}
		compact
		class={cls}
	/>
{/snippet}

{#snippet viewAll(href: string)}
	<LinkAction {href}>{m.cms_dashboard_view_all()}</LinkAction>
{/snippet}

<Page
	width="wide"
	title={m.cms_dashboard()}
	description={m.cms_dashboard_welcome()}
	primaryAction={data.shop
		? { label: m.shop_dashboard_view_orders(), phoneIcon: ShoppingCart, href: resolve('/(admin)/admin/shop/orders') }
		: { label: m.cms_quick_new_article(), href: resolve('/(admin)/admin/articles/new') }}
	secondaryActions={data.shop
		? [{ label: m.shop_admin_new_product(), href: resolve('/(admin)/admin/shop/products/new') }]
		: []}
>
	<!-- #172: no shipping set up means checkout charges ฿0 for delivery. -->
	{#if data.shippingUnset}
		<Banner tone="critical" title={m.shop_shipadm_none_title()} class="mb-[var(--admin-space-section)]">
			{m.shop_shipadm_none_body()}
			{#snippet action()}
				<LinkAction href={resolve('/(admin)/admin/shop/shipping')}>{m.shop_shipadm_set_up()}</LinkAction>
			{/snippet}
		</Banner>
	{/if}
	{#if isFreshInstall}
		<!--
			A brand-new install used to render eight panels, six of them
			empty — which reads as a broken deployment rather than a new
			one. One instruction is more useful and more honest.
		-->
		<!-- 5.2: the type the owner just picked at setup, and where to change it. -->
		{@render siteType('mb-6')}
		<!-- #364: the call to action follows the site type. -->
		{#if isStore}
			<EmptyState title={m.cms_dashboard_start_store_title()} description={m.cms_dashboard_start_store_body()}>
				{#snippet action()}
					<Button href={resolve('/(admin)/admin/shop/products/new')}>
						{m.shop_admin_new_product()}
					</Button>
				{/snippet}
			</EmptyState>
		{:else}
			<EmptyState title={m.cms_dashboard_start_title()} description={m.cms_dashboard_start_body()}>
				{#snippet action()}
					<Button href={resolve('/(admin)/admin/articles/new')}>
						{m.cms_quick_new_article()}
					</Button>
				{/snippet}
			</EmptyState>
		{/if}
	{:else}
		<Stack gap="section" class="gap-8">
			<!-- ─────────────── 1. NEEDS YOU ───────────────
			     First, above sales and reach: it is the work to do. Only
			     the lists with something in them show; with nothing to
			     do, the band is one "all caught up" row. -->
			<Stack as="section" gap="tight">
				{@render band(m.cms_dashboard_needs_you())}
				{#if storeActions.length > 0 && home}
					<StoreNextActions actions={storeActions} lowStockThreshold={home.lowStockThreshold} />
				{/if}
				{#if needsCount === 0 && storeActions.length === 0}
					<Card>
						<p class="type-body flex items-center gap-2">
							<CircleCheck class="h-5 w-5 shrink-0 text-[color:var(--admin-success-text)]" aria-hidden="true" />
							<span>
								<span class="type-medium">{m.cms_dashboard_caught_up()}</span>
								<span class="ink-subdued"> · {home ? m.shop_home_caught_up_body() : m.cms_dashboard_caught_up_body()}</span>
							</span>
						</p>
					</Card>
				{:else if needsCount > 0}
					<div class="grid gap-[var(--admin-space-section)] [&>*]:min-w-0 {needsCols}">
						{#if needsDrafts}
							<Card title={m.cms_dashboard_drafts_title()} flush>
								{#snippet action()}{@render viewAll(resolve('/(admin)/admin/articles?status=draft'))}{/snippet}
								<List>
									{#each drafts as d (d.id)}
										<ListRow
											href={resolve('/(admin)/admin/articles/[id]', { id: d.id })}
											title={d.title}
											meta={relativeTime(d.updatedAt)}
										/>
									{/each}
								</List>
							</Card>
						{/if}

						{#if needsScheduled}
							<Card title={m.cms_dashboard_scheduled_title()} flush>
								{#snippet titleMeta()}
									{#if stats.scheduled > 0}<Badge variant="outline">{stats.scheduled}</Badge>{/if}
								{/snippet}
								<List>
									{#each scheduled as a (a.id)}
										<ListRow
											href={resolve('/(admin)/admin/articles/[id]', { id: a.id })}
											title={a.title}
											meta="{relativeTime(a.publishedAt)} · {a.slug}"
										/>
									{/each}
								</List>
							</Card>
						{/if}

						<!--
							Content gaps: visitors asked for these in their own words and
							got nothing. The most directly actionable list on the page.
						-->
						{#if needsGaps}
							<Card title={m.cms_dashboard_gaps_title()} description={m.cms_dashboard_gaps_help()} flush>
								<List>
									{#each data.noResultTerms as t (t.term)}
										<ListRow title={t.term}>
											{#snippet trailing()}<span class="ink-subdued">{t.hits}</span>{/snippet}
										</ListRow>
									{/each}
								</List>
							</Card>
						{/if}
					</div>
				{/if}
			</Stack>

			<!-- Shop (#160 C9): plugin-gated, admin+ — data.shop is null otherwise.
			     First when present: a shop owner opens the dashboard for today's
			     orders, so they lead instead of sitting below the article widgets. -->
			{#if data.shop}
				<Stack as="section" gap="tight">
					{@render band(m.shop_dashboard_title())}
					<Stack gap="section">
					{#if home}
					<!-- #363: sales in Bangkok days (today, today + 6 before), then
					     the three queues, each opening its filtered list. -->
					<div class="grid grid-cols-2 gap-[var(--admin-space-section)] sm:grid-cols-3 xl:grid-cols-5">
						<StatCard
							label={m.shop_home_sales_today()}
							value={money(home.sales.today.revenueSatang)}
							hint={m.shop_home_orders_hint({ count: num(home.sales.today.orders) })}
							lead={home.sales.today.orders > 0}
							href={resolve('/(admin)/admin/shop/orders?date=today')}
						/>
						<StatCard
							label={m.shop_home_sales_7d()}
							value={money(home.sales.week.revenueSatang)}
							hint={m.shop_home_orders_hint({ count: num(home.sales.week.orders) })}
							href={resolve('/(admin)/admin/shop/orders?date=7d')}
						/>
						<StatCard
							label={m.shop_home_to_fulfil()}
							value={num(home.counts.toFulfil)}
							tone={home.counts.toFulfil > 0 ? 'warn' : 'neutral'}
							href={resolve('/(admin)/admin/shop/orders?view=unfulfilled')}
						/>
						<StatCard
							label={m.shop_home_unpaid()}
							value={num(home.counts.unpaid)}
							href={resolve('/(admin)/admin/shop/orders?view=unpaid')}
						/>
						<StatCard
							label={m.shop_home_slips()}
							value={num(home.counts.slipsToReview)}
							tone={home.counts.slipsToReview > 0 ? 'warn' : 'neutral'}
							href={resolve('/(admin)/admin/shop/payments/slips')}
						/>
					</div>

					<div class="grid gap-[var(--admin-space-section)] [&>*]:min-w-0 lg:grid-cols-2">
						<Card title={m.shop_home_top_products()} flush>
							{#if home.topProducts.length > 0}
								<List>
									{#each home.topProducts as p, i (p.productId)}
										<ListRow
											href={resolve('/(admin)/admin/shop/products/[id]', { id: p.productId })}
											title={p.title}
											meta={m.shop_home_top_units({ count: num(p.units) })}
										>
											{#snippet leading()}
												<span class="type-help ink-subdued block w-6 tabular-nums">#{i + 1}</span>
											{/snippet}
											{#snippet trailing()}<span>{money(p.revenueSatang)}</span>{/snippet}
										</ListRow>
									{/each}
								</List>
							{:else}
								<p class="type-help ink-subdued px-[var(--admin-space-card)] py-4">{m.shop_dashboard_orders_empty()}</p>
							{/if}
						</Card>

						<Card title={m.shop_home_payments_title()} description={m.shop_home_payments_help()} flush>
							{#snippet action()}
								<LinkAction href={resolve('/(admin)/admin/shop/payments')}>{m.shop_home_payments_settings()}</LinkAction>
							{/snippet}
							<List>
								{#each paymentMethods as pm (pm.key)}
									<ListRow title={pm.label}>
										{#snippet trailing()}
											<StatusBadge
												status={pm.on ? 'on' : 'off'}
												tone={pm.on ? 'success' : 'neutral'}
												label={pm.on ? m.shop_home_pm_on() : m.shop_home_pm_off()}
											/>
										{/snippet}
									</ListRow>
								{/each}
								{#each home.payments.gateways as g (g.provider)}
									<ListRow
										title={m.shop_home_webhook_last({ provider: providerName(g.provider) })}
										meta={g.lastWebhookAt ? relativeTime(g.lastWebhookAt) : m.shop_home_webhook_never()}
									/>
								{/each}
							</List>
						</Card>
					</div>
					{/if}

					{#if data.shop.recentOrders.length > 0 || data.shop.lowStock.length > 0}
					<div
						class="grid gap-[var(--admin-space-section)] [&>*]:min-w-0 {data.shop.recentOrders.length > 0 &&
						data.shop.lowStock.length > 0
							? 'lg:grid-cols-2'
							: ''}"
					>
						{#if data.shop.recentOrders.length > 0}
						<Card title={m.shop_dashboard_recent_orders()} flush>
							{#snippet action()}{@render viewAll(resolve('/(admin)/admin/shop/orders'))}{/snippet}
								<List>
									{#each data.shop.recentOrders as order (order.id)}
										<!-- The badge sits under the number, not beside it: the
										     number's last digits are what tell orders apart. -->
										<ListRow
											href={resolve('/(admin)/admin/shop/orders/[id]', { id: order.id })}
											title={order.orderNumber}
											titleClass="tabular-nums"
											meta={order.email}
										>
											{#snippet subline()}
												<StatusBadge domain="payment" status={order.financialStatus} />
											{/snippet}
											{#snippet trailing()}
												<span>{money(order.totalSatang)}</span>
											{/snippet}
										</ListRow>
									{/each}
								</List>
						</Card>
						{/if}

						{#if data.shop.lowStock.length > 0}
						<!-- #368 part 6: variants at or below their reorder point. -->
						<Card
							title={m.shop_dashboard_low_stock()}
							description={m.shop_home_low_count({ count: num(data.shop.lowStockTotal) })}
							flush
						>
							{#snippet action()}{@render viewAll(`${resolve('/(admin)/admin/shop/inventory')}?stock=low`)}{/snippet}
								<List>
									{#each data.shop.lowStock as row (row.variantId)}
										{@const variant = row.productTitle ? variantLabel(row.variantTitle) : ''}
										<ListRow
											href={resolve('/(admin)/admin/shop/products/[id]', { id: row.productId })}
											title={row.productTitle ?? row.variantTitle}
											meta={variant
												? `${variant} · ${m.shop_home_low_point({ count: num(row.point) })}`
												: m.shop_home_low_point({ count: num(row.point) })}
										>
											{#snippet trailing()}
												<span class="tabular-nums {row.available <= 0 ? 'ink-critical' : 'ink-subdued'}">
													{m.shop_home_low_left({ count: num(row.available) })}
												</span>
											{/snippet}
										</ListRow>
									{/each}
								</List>
							{#snippet footer()}
								{#if data.shop?.lowStockPoLines}
									<Button
										variant="outline"
										size="sm"
										href={`${resolve('/(admin)/admin/shop/purchase-orders/new')}?lines=${encodeURIComponent(data.shop.lowStockPoLines)}`}
									>
										<ClipboardList aria-hidden="true" />
										{m.inv_reorder_create()}
									</Button>
								{/if}
							{/snippet}
						</Card>
						{/if}
					</div>
					{/if}
					</Stack>
				</Stack>
			{/if}

			<!-- ─────────────── 2. REACH ─────────────── -->
			<Stack as="section" gap="tight">
				{@render band(m.cms_dashboard_reach())}
				<Stack gap="section">
				<div class="grid gap-[var(--admin-space-section)] [&>*]:min-w-0 lg:grid-cols-3">
					<!-- Headline number + trend -->
					<Card class="lg:col-span-2">
						<div>
							<div class="type-help type-medium ink-subdued">{m.cms_dashboard_views_30d()}</div>
							<div class="mt-1 flex items-baseline gap-2">
								<span class="type-display">{views ? num(views.current) : '—'}</span>
								{#if viewsDelta !== null}
									<!-- Tone colours the NUMBER, never the card. -->
									<span
										class="type-body type-medium tabular-nums {deltaTone === 'good'
											? 'ink-success'
											: deltaTone === 'warn'
												? 'text-[color:var(--admin-attention-text)]'
												: 'ink-subdued'}"
									>
										{viewsDelta > 0 ? '+' : ''}{viewsDelta}%
									</span>
								{/if}
							</div>
							<div class="type-help ink-subdued mt-0.5">
								{viewsDelta !== null
									? m.cms_dashboard_views_vs_previous()
									: m.cms_dashboard_views_no_baseline()}
							</div>
						</div>
						{#if hasViews && data.dailyViews.length > 0}
							<TrendChart points={data.dailyViews} label={m.cms_dashboard_trend_label()} />
						{:else}
							<EmptyState
								size="sm"
								title={m.cms_dashboard_trend_empty_title()}
								description={m.cms_dashboard_trend_empty_body()}
							/>
						{/if}
					</Card>

					<!-- Publishing posture: only the counts a decision follows from. -->
					<div class="grid grid-cols-2 gap-[var(--admin-space-section)] lg:grid-cols-1 lg:content-start">
						<StatCard
							label={m.cms_stat_published()}
							value={stats.published}
							hint={stats.newThisWeek > 0
								? m.cms_dashboard_new_this_week({ count: stats.newThisWeek })
								: undefined}
							href={resolve('/(admin)/admin/articles')}
						/>
						<StatCard
							label={m.cms_stat_drafts()}
							value={stats.drafts}
							tone={stats.drafts > 0 ? 'warn' : 'neutral'}
							href={resolve('/(admin)/admin/articles?status=draft')}
						/>
					</div>
				</div>

				<!-- Top articles, each with its own 14-day shape. Hidden while empty. -->
				{#if data.topArticles.length > 0}
				<Card title={m.cms_dashboard_top_articles()} flush>
						<List>
							{#each data.topArticles as r, i (r.path)}
								<ListRow
									href={r.articleId
										? resolve('/(admin)/admin/articles/[id]', { id: r.articleId })
										: undefined}
									title={r.title}
									meta={r.path}
								>
									{#snippet leading()}
										<span class="type-help ink-subdued block w-6 tabular-nums">#{i + 1}</span>
									{/snippet}
									{#snippet trailing()}
										{#if r.spark.length > 0}
											<span class="hidden w-24 sm:block">
												<Sparkline points={r.spark} label={m.cms_dashboard_spark_label()} />
											</span>
										{/if}
										<span class="w-14 text-right">{num(r.total)}</span>
									{/snippet}
								</ListRow>
							{/each}
						</List>
				</Card>
				{/if}
				</Stack>
			</Stack>

			<!-- ─────────────── 3. REFERENCE ─────────────── -->
			<Stack as="section" gap="tight">
				{@render band(m.cms_dashboard_reference())}
				<Stack gap="section">
				{#if coverageIncomplete || data.topSearchTerms.length > 0}
				<div
					class="grid gap-[var(--admin-space-section)] [&>*]:min-w-0 {coverageIncomplete &&
					data.topSearchTerms.length > 0
						? 'lg:grid-cols-2'
						: ''}"
				>
					<!--
						Coverage only when a locale is behind. A permanently
						full green bar teaches the eye to skip this region.
					-->
					{#if coverageIncomplete}
						<Card title={m.cms_dashboard_coverage_title()} description={m.cms_dashboard_coverage_help()}>
							{#each [{ code: 'EN', done: coverage.en }, { code: 'TH', done: coverage.th }] as row (row.code)}
								<div>
									<div class="type-help type-medium flex items-center justify-between">
										<span>{row.code}</span>
										<span class="ink-subdued tabular-nums">
											{row.done} / {coverage.total} ({pct(row.done, coverage.total)}%)
										</span>
									</div>
									<div class="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
										<div
											class="h-full rounded-full bg-primary"
											style="width: {pct(row.done, coverage.total)}%"
										></div>
									</div>
								</div>
							{/each}
						</Card>
					{/if}

					<!-- Most-searched terms: interesting, not actionable. Reference. -->
					{#if data.topSearchTerms.length > 0}
					<Card title={m.cms_dashboard_top_search_terms()} flush>
							<List>
								{#each data.topSearchTerms as t (t.term)}
									<ListRow
										href={resolve(`/(www)/${getLocale()}/blog?q=${encodeURIComponent(t.term)}`)}
										title={t.term}
									>
										{#snippet trailing()}<span class="ink-subdued">{t.hits}</span>{/snippet}
									</ListRow>
								{/each}
							</List>
					</Card>
					{/if}
				</div>
				{/if}

				{#if data.showActivity && activity.length > 0}
					<Card title={m.cms_dashboard_activity_title()} flush>
						{#snippet action()}{@render viewAll(resolve('/(admin)/admin/audit'))}{/snippet}
							<List>
								{#each activity as row (row.id)}
									<ListRow
										title={row.actorName ?? row.actorEmail ?? m.cms_dashboard_unknown_actor()}
										meta={entityLabel(row)}
									>
										{#snippet trailing()}
											<Badge variant={actionVariant(row.action)} title={row.action}>{auditVerbLabel(row.action)}</Badge>
											<span class="type-help ink-subdued">{relativeTime(row.createdAt)}</span>
										{/snippet}
									</ListRow>
								{/each}
							</List>
					</Card>
				{/if}

				<!-- 5.2: website or online store. Reference, so it sits last. -->
				{@render siteType('')}
				</Stack>
			</Stack>
		</Stack>
	{/if}
</Page>
