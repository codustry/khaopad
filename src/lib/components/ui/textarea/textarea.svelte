<script lang="ts">
	/**
	 * Multi-line text (5.2, from Tonbab's `ui/textarea`). Grows with its
	 * content where the browser supports `field-sizing`, from a 4rem
	 * floor. `type-control` keeps the text 16px on phones (iOS zooms into
	 * smaller fields) and 14px from md.
	 */
	import { cn } from '$lib/utils';
	import type { HTMLTextareaAttributes } from 'svelte/elements';
	import { FIELD_FRAME, FIELD_STATES } from '../field-frame';

	type Props = {
		value?: string | null;
		ref?: HTMLTextAreaElement | null;
		class?: string;
	} & Omit<HTMLTextareaAttributes, 'class' | 'value' | 'children'>;

	let { value = $bindable(''), ref = $bindable(null), class: className = '', ...rest }: Props = $props();
</script>

<textarea
	bind:this={ref}
	bind:value
	data-slot="textarea"
	class={cn(
		FIELD_FRAME,
		FIELD_STATES,
		'type-control flex field-sizing-content min-h-16 w-full px-[var(--admin-control-px)] py-2',
		className
	)}
	{...rest}
></textarea>
