<script lang="ts">
	/** The two stock reports, as tabs at the top of each (#368 part 6). */
	import { resolve } from '$app/paths';
	import * as m from '$lib/paraglide/messages';

	let { current }: { current: 'value' | 'movements' } = $props();

	const tabs = [
		{ id: 'value', label: m.stock_report_value_title(), href: resolve('/(admin)/admin/reports/stock') },
		{ id: 'movements', label: m.stock_report_moves_title(), href: resolve('/(admin)/admin/reports/stock/movements') }
	] as const;
</script>

<nav aria-label={m.stock_report_nav()} class="flex gap-1 overflow-x-auto border-b border-border">
	{#each tabs as t (t.id)}
		<a
			href={t.href}
			aria-current={current === t.id ? 'page' : undefined}
			class="type-body type-medium -mb-px inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-10 {current ===
			t.id
				? 'border-foreground text-foreground'
				: 'border-transparent text-muted-foreground hover:text-foreground'}"
		>
			{t.label}
		</a>
	{/each}
</nav>
