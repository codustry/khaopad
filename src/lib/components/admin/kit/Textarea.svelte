<script lang="ts">
	/**
	 * The admin multi-line field: the same frame (ui/field-frame.ts),
	 * padding and text size as `TextInput`. `rows` sets the starting height (3 by
	 * default); it grows with the browser's resize handle, vertically only.
	 */
	import { cn } from '$lib/utils';
	import type { HTMLTextareaAttributes } from 'svelte/elements';
	import { FIELD_FRAME, FIELD_STATES } from '$lib/components/ui/field-frame';

	type Props = {
		value?: string | null;
		class?: string;
	} & Omit<HTMLTextareaAttributes, 'class' | 'value'>;

	let { value = $bindable(''), rows = 3, class: className = '', ...rest }: Props = $props();
</script>

<textarea
	bind:value
	{rows}
	class={cn(
		FIELD_FRAME,
		FIELD_STATES,
		'type-control block w-full resize-y px-[var(--admin-control-px)] py-2',
		className
	)}
	{...rest}
></textarea>
