<script lang="ts">
	/**
	 * Tooltip (5.2, from Tonbab's `ui/tooltip`): an inverted chip with an
	 * arrow, for the name of an icon-only control (the collapsed sidebar
	 * rail). It repeats a name the control already has (`aria-label` or
	 * sr-only text); it never carries information of its own, because
	 * touch screens do not show it.
	 */
	import { Tooltip as TooltipPrimitive } from 'bits-ui';
	import { cn } from '$lib/utils';
	import { OVERLAY_Z, overlayPortalTarget } from '../portal-target';

	let {
		ref = $bindable(null),
		class: className,
		sideOffset = 6,
		side = 'top',
		children,
		...rest
	}: TooltipPrimitive.ContentProps = $props();
</script>

<TooltipPrimitive.Portal to={overlayPortalTarget()}>
	<TooltipPrimitive.Content
		bind:ref
		data-slot="tooltip-content"
		{sideOffset}
		{side}
		class={cn(
			'type-help w-fit max-w-xs rounded-md bg-foreground px-3 py-1.5 text-background transition-opacity duration-100 starting:opacity-0 motion-reduce:transition-none',
			OVERLAY_Z.floating,
			className
		)}
		{...rest}
	>
		{@render children?.()}
		<TooltipPrimitive.Arrow class="text-foreground" />
	</TooltipPrimitive.Content>
</TooltipPrimitive.Portal>
