<script lang="ts">
	/**
	 * A field with addons inside its frame (5.2, from Tonbab's
	 * `ui/input-group`): a unit, an icon, a short text or a small button
	 * before or after the text. The group is the frame and takes the
	 * focus ring when its control has focus, so the addon and the text
	 * read as one field. Height follows `--admin-control-h`; a group
	 * with a textarea grows.
	 */
	import { cn } from '$lib/utils';
	import type { HTMLAttributes } from 'svelte/elements';
	import type { Snippet } from 'svelte';
	import { FIELD_FRAME, FIELD_GROUP_STATES } from '../field-frame';

	let {
		class: className = '',
		children,
		...rest
	}: HTMLAttributes<HTMLDivElement> & { class?: string; children?: Snippet } = $props();
</script>

<div
	data-slot="input-group"
	role="group"
	class={cn(
		FIELD_FRAME,
		FIELD_GROUP_STATES,
		'group/input-group relative flex h-[var(--admin-control-h)] w-full min-w-0 items-center has-[>textarea]:h-auto',
		className
	)}
	{...rest}
>
	{@render children?.()}
</div>
