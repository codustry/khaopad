<script lang="ts" module>
	import { tv, type VariantProps } from 'tailwind-variants';

	export const inputGroupAddonVariants = tv({
		base: "ink-subdued flex h-auto cursor-text select-none items-center justify-center gap-2 py-1.5 [&>svg:not([class*='size-'])]:size-4",
		variants: {
			align: {
				'inline-start': 'order-first pl-[var(--admin-control-px)] has-[>button]:pl-1',
				'inline-end': 'order-last pr-[var(--admin-control-px)] has-[>button]:pr-1'
			}
		},
		defaultVariants: { align: 'inline-start' }
	});

	export type InputGroupAddonAlign = VariantProps<typeof inputGroupAddonVariants>['align'];
</script>

<script lang="ts">
	import { cn } from '$lib/utils';
	import type { HTMLAttributes } from 'svelte/elements';
	import type { Snippet } from 'svelte';

	let {
		class: className = '',
		align = 'inline-start',
		children,
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		class?: string;
		align?: InputGroupAddonAlign;
		children?: Snippet;
	} = $props();
</script>

<!-- A click on the addon (not on a button inside it) focuses the field. -->
<div
	role="presentation"
	data-slot="input-group-addon"
	data-align={align}
	class={cn(inputGroupAddonVariants({ align }), className)}
	onclick={(e) => {
		if ((e.target as HTMLElement).closest('button')) return;
		e.currentTarget.parentElement?.querySelector<HTMLElement>('input, textarea')?.focus();
	}}
	{...rest}
>
	{@render children?.()}
</div>
