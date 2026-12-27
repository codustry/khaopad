<script lang="ts">
	import { cn } from '$lib/utils';
	import type { HTMLAttributes } from 'svelte/elements';
	import type { Snippet } from 'svelte';

	let {
		class: className = '',
		children,
		...rest
	}: HTMLAttributes<HTMLSpanElement> & { class?: string; children?: Snippet } = $props();
</script>

<span class={cn('ink-subdued flex items-center gap-2 whitespace-nowrap', className)} {...rest}>
	{@render children?.()}
</span>
