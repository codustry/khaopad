<script lang="ts" module>
	/**
	 * The admin button (5.2), ported from Tonbab's `ui/button`.
	 *
	 * Look: 8px radius, a transparent 1px border so outline and filled
	 * buttons are the same size, a 3px focus ring at half strength with a
	 * ring-coloured border, a 1px press, and a tinted destructive variant
	 * (red text on a 10% red fill) so Delete is clear without shouting.
	 *
	 * Size: Tonbab's scale with a mouse from md up (32px default, 28 sm,
	 * 24 xs, 36 lg). Phones and touch screens get 44×44 at every size,
	 * not Tonbab's 40 (`pointer-coarse:h-10`): the admin's touch guard
	 * (scripts/admin-touch-audit.mjs) measures 44. The rule is written
	 * `h-11 md:pointer-fine:h-8`, so only a mouse at md and up gets the
	 * dense size and there is no ordering between two media queries.
	 *
	 * The storefront keeps `$lib/components/ui/button`; admin code imports
	 * this one from the kit (guarded in kit-guard.node.test.ts). Text size
	 * comes from the `type-body` token through the `[data-slot="button"]`
	 * rule in app.css, so there is no text-* class here.
	 */
	import { tv, type VariantProps } from 'tailwind-variants';

	export const buttonVariants = tv({
		base: "group/button inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-transparent bg-clip-padding font-medium outline-none transition-all select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:translate-y-0 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
		variants: {
			variant: {
				default: 'bg-primary text-primary-foreground hover:bg-primary/80',
				outline:
					'border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground',
				secondary:
					'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--color-secondary),var(--color-foreground)_5%)] aria-expanded:bg-secondary',
				ghost:
					'hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground',
				destructive:
					'bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20',
				link: 'text-primary underline-offset-4 hover:underline'
			},
			size: {
				default:
					'h-11 min-w-11 gap-1.5 px-3 md:pointer-fine:h-8 md:pointer-fine:min-w-0 md:pointer-fine:px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
				xs: 'h-11 min-w-11 gap-1 px-2.5 md:pointer-fine:h-6 md:pointer-fine:min-w-0 md:pointer-fine:rounded-md md:pointer-fine:px-2 [&_svg:not([class*=size-])]:size-3',
				sm: 'h-11 min-w-11 gap-1 px-3 md:pointer-fine:h-7 md:pointer-fine:min-w-0 md:pointer-fine:rounded-md md:pointer-fine:px-2.5 [&_svg:not([class*=size-])]:size-3.5',
				lg: 'h-11 min-w-11 gap-1.5 px-4 md:pointer-fine:h-9 md:pointer-fine:min-w-0 md:pointer-fine:px-3',
				icon: 'size-11 md:pointer-fine:size-8',
				'icon-xs':
					'size-11 md:pointer-fine:size-6 md:pointer-fine:rounded-md [&_svg:not([class*=size-])]:size-3',
				'icon-sm': 'size-11 md:pointer-fine:size-7 md:pointer-fine:rounded-md',
				'icon-lg': 'size-11 md:pointer-fine:size-9'
			}
		},
		defaultVariants: { variant: 'default', size: 'default' }
	});

	export type ButtonVariant = VariantProps<typeof buttonVariants>['variant'];
	export type ButtonSize = VariantProps<typeof buttonVariants>['size'];
</script>

<script lang="ts">
	import { cn } from '$lib/utils';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
	import type { Snippet } from 'svelte';

	type Common = {
		variant?: ButtonVariant;
		size?: ButtonSize;
		class?: string;
		children?: Snippet;
		ref?: HTMLElement | null;
	};
	type Props =
		| (Common & { href: string } & Omit<HTMLAnchorAttributes, 'class' | 'children'>)
		| (Common & { href?: undefined } & Omit<HTMLButtonAttributes, 'class' | 'children'>);

	let {
		class: className = '',
		variant,
		size,
		href,
		ref = $bindable(null),
		children,
		...rest
	}: Props = $props();
</script>

{#if href}
	<a
		bind:this={ref}
		{href}
		data-slot="button"
		class={cn(buttonVariants({ variant, size }), className)}
		{...rest as HTMLAnchorAttributes}
	>
		{@render children?.()}
	</a>
{:else}
	<button
		bind:this={ref}
		data-slot="button"
		class={cn(buttonVariants({ variant, size }), className)}
		{...rest as HTMLButtonAttributes}
	>
		{@render children?.()}
	</button>
{/if}
