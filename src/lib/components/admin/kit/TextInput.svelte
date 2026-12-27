<script lang="ts">
	/**
	 * The admin text field.
	 *
	 * 44px tall on phones and touch screens (the tap target; a text field
	 * cannot borrow a hit area from its wrapper the way a button can) and
	 * 32px with a mouse from md, with 16px text on phones so iOS Safari
	 * does not zoom on focus. The frame and focus ring are Tonbab's
	 * (ui/field-frame.ts): no shadow, a hairline border, 12px side
	 * padding, a 3px ring at half strength on focus.
	 *
	 * - `width`: `full` (default) fills the column; `short` (10rem) is for
	 *   numbers, money, hours and days, so every number field on a screen
	 *   lines up at the same width; `medium` (20rem) is for names and IDs.
	 * - `prefix` / `suffix`: a unit inside the field ("฿", "hours"),
	 *   drawn with ui/input-group. The unit is decorative (aria-hidden);
	 *   say it in the label too.
	 *
	 * Use inside `FormField`, which supplies the id and describedby.
	 */
	import { cn } from '$lib/utils';
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { FIELD_FRAME, FIELD_STATES } from '$lib/components/ui/field-frame';
	import * as InputGroup from '$lib/components/ui/input-group';

	export type FieldWidth = 'full' | 'short' | 'medium';

	type Props = {
		value?: string | number | null;
		width?: FieldWidth;
		prefix?: string;
		suffix?: string;
		class?: string;
	} & Omit<HTMLInputAttributes, 'class' | 'value' | 'prefix'>;

	let {
		value = $bindable(''),
		width = 'full',
		prefix,
		suffix,
		class: className = '',
		...rest
	}: Props = $props();

	const WIDTHS: Record<FieldWidth, string> = {
		full: 'w-full',
		short: 'w-full max-w-40',
		medium: 'w-full max-w-xs'
	};
</script>

{#if prefix || suffix}
	<InputGroup.Root class={cn(WIDTHS[width], className)}>
		{#if prefix}
			<InputGroup.Addon aria-hidden="true">{prefix}</InputGroup.Addon>
		{/if}
		<InputGroup.Input bind:value {...rest} />
		{#if suffix}
			<InputGroup.Addon align="inline-end" aria-hidden="true">{suffix}</InputGroup.Addon>
		{/if}
	</InputGroup.Root>
{:else}
	<input
		bind:value
		class={cn(
			FIELD_FRAME,
			FIELD_STATES,
			'type-control block h-[var(--admin-control-h)] px-[var(--admin-control-px)]',
			WIDTHS[width],
			className
		)}
		{...rest}
	/>
{/if}
