<script lang="ts">
	/**
	 * A small button inside an input group (clear, copy, show password).
	 * Ghost by default. 44px on touch screens like every admin button,
	 * so the group grows on phones only if the button is taller than the
	 * field (it is not: both are 44px).
	 */
	import Button, { type ButtonSize, type ButtonVariant } from '$lib/components/admin/kit/Button.svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import type { Snippet } from 'svelte';
	import { cn } from '$lib/utils';

	let {
		class: className = '',
		variant = 'ghost',
		size = 'icon-xs',
		type = 'button',
		children,
		...rest
	}: Omit<HTMLButtonAttributes, 'class' | 'children'> & {
		class?: string;
		variant?: ButtonVariant;
		size?: ButtonSize;
		children?: Snippet;
	} = $props();
</script>

<Button {type} {variant} {size} class={cn('shadow-none', className)} {...rest}>
	{@render children?.()}
</Button>
