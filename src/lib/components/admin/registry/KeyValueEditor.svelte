<script lang="ts">
	/**
	 * Editor for a `keyvalue` registry field (#386): an ordered list of
	 * key/value rows, the plain spec table. Rows move with up/down buttons
	 * (reachable by keyboard and on a phone, unlike drag). The whole list
	 * posts as one JSON value under `name`; the server trims it and drops
	 * blank rows.
	 */
	import { ArrowDown, ArrowUp, Plus, Trash2 } from '@lucide/svelte';
	import { Input } from '$lib/components/ui';
	import { Button } from '$lib/components/admin/kit';
	import * as m from '$lib/paraglide/messages';

	type Row = { id: number; key: string; value: string };

	let {
		name,
		inputId,
		value
	}: {
		name: string;
		/** Id for the first key input, so the field's label points at it. */
		inputId: string;
		value: unknown;
	} = $props();

	let nextId = 0;
	function toRows(v: unknown): Row[] {
		if (!Array.isArray(v)) return [];
		return v
			.filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
			.map((r) => ({
				id: nextId++,
				key: typeof r.key === 'string' ? r.key : String(r.key ?? ''),
				value: typeof r.value === 'string' ? r.value : String(r.value ?? '')
			}));
	}

	// Seeded once from the stored value; the editor owns the rows after.
	// svelte-ignore state_referenced_locally
	let rows = $state<Row[]>(toRows(value));
	if (rows.length === 0) rows.push({ id: nextId++, key: '', value: '' });

	const posted = $derived(JSON.stringify(rows.map(({ key, value }) => ({ key, value }))));

	function add() {
		rows.push({ id: nextId++, key: '', value: '' });
	}
	function remove(i: number) {
		rows.splice(i, 1);
		if (rows.length === 0) add();
	}
	function move(i: number, by: -1 | 1) {
		const j = i + by;
		if (j < 0 || j >= rows.length) return;
		[rows[i], rows[j]] = [rows[j], rows[i]];
	}
</script>

<input type="hidden" {name} value={posted} />
<ol class="space-y-2" data-keyvalue={name}>
	{#each rows as row, i (row.id)}
		<li class="flex flex-col gap-2 rounded-md border border-border p-2 sm:flex-row sm:items-center sm:border-0 sm:p-0">
			<Input
				id={i === 0 ? inputId : undefined}
				bind:value={row.key}
				placeholder={m.admin_kv_key()}
				aria-label={m.admin_kv_key_n({ n: String(i + 1) })}
				class="sm:w-2/5"
			/>
			<Input
				bind:value={row.value}
				placeholder={m.admin_kv_value()}
				aria-label={m.admin_kv_value_n({ n: String(i + 1) })}
				class="sm:flex-1"
			/>
			<div class="flex shrink-0 justify-end gap-1">
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					disabled={i === 0}
					onclick={() => move(i, -1)}
					aria-label={m.admin_kv_move_up({ n: String(i + 1) })}
				>
					<ArrowUp class="h-3.5 w-3.5" />
				</Button>
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					disabled={i === rows.length - 1}
					onclick={() => move(i, 1)}
					aria-label={m.admin_kv_move_down({ n: String(i + 1) })}
				>
					<ArrowDown class="h-3.5 w-3.5" />
				</Button>
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					onclick={() => remove(i)}
					aria-label={m.admin_kv_remove({ n: String(i + 1) })}
				>
					<Trash2 class="h-3.5 w-3.5" />
				</Button>
			</div>
		</li>
	{/each}
</ol>
<Button type="button" variant="outline" size="sm" onclick={add}>
	<Plus class="h-3.5 w-3.5" />
	{m.admin_kv_add()}
</Button>
