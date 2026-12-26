<script lang="ts">
	import { cn } from '$lib/utils';
	import type { HTMLInputAttributes } from 'svelte/elements';

	type Props = {
		value?: string | number | null;
		ref?: HTMLInputElement | null;
		class?: string;
	} & Omit<HTMLInputAttributes, 'class' | 'value'>;

	let { value = $bindable(''), ref = $bindable(null), class: className = '', ...rest }: Props = $props();
</script>

<!-- The group draws the frame and the focus ring; the input is bare. -->
<input
	bind:this={ref}
	bind:value
	data-slot="input-group-control"
	class={cn(
		'type-control h-full min-w-0 flex-1 bg-transparent px-[var(--admin-control-px)] outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed group-has-[>[data-align=inline-start]]/input-group:pl-2 group-has-[>[data-align=inline-end]]/input-group:pr-2',
		className
	)}
	{...rest}
/>
