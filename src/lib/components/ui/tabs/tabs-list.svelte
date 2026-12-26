<script lang="ts" module>
	import { tv, type VariantProps } from 'tailwind-variants';

	/**
	 * Tabs (5.2, from Tonbab's `ui/tabs`). `default` is a pill group on a
	 * muted track, for switching views of one thing (Preview / Code).
	 * `line` is an underlined strip, for sections of a screen. The list
	 * scrolls sideways on a phone instead of wrapping.
	 */
	export const tabsListVariants = tv({
		base: 'group/tabs-list inline-flex w-fit max-w-full items-center overflow-x-auto text-muted-foreground group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col',
		variants: {
			variant: {
				default: 'rounded-lg bg-muted p-[3px]',
				line: 'gap-1 border-b border-border'
			}
		},
		defaultVariants: { variant: 'default' }
	});

	export type TabsListVariant = VariantProps<typeof tabsListVariants>['variant'];
</script>

<script lang="ts">
	import { Tabs as TabsPrimitive } from 'bits-ui';
	import { cn } from '$lib/utils';

	let {
		ref = $bindable(null),
		variant = 'default',
		class: className,
		...rest
	}: TabsPrimitive.ListProps & { variant?: TabsListVariant } = $props();
</script>

<TabsPrimitive.List
	bind:ref
	data-slot="tabs-list"
	data-variant={variant}
	class={cn(tabsListVariants({ variant }), className)}
	{...rest}
/>
