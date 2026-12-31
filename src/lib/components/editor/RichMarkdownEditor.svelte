<script lang="ts">
	/**
	 * Rich text by default, Markdown on request; Markdown is what's stored.
	 *
	 * The rich pane (Tiptap) is loaded with `import()` the first time it is
	 * shown, so the product page's own chunk doesn't grow and the server
	 * never evaluates the editor. Until it arrives the field shows the
	 * stored text read-only, and the hidden input below keeps the form
	 * posting the exact stored value, so a save without an edit changes
	 * nothing.
	 *
	 * The choice of mode is remembered in this browser. A value the rich
	 * editor can't hold without changing it (raw HTML and the like) opens
	 * in Markdown with a note, whatever the remembered choice.
	 */
	import { onMount, type Component } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import MarkdownEditor from './MarkdownEditor.svelte';
	import { RICH_MODE_STORAGE_KEY, readRichMode, type DescriptionMode } from './rich-mode';

	let {
		value = $bindable(''),
		name,
		id = undefined as string | undefined,
		label = undefined as string | undefined,
		rows = 8
	}: {
		value?: string;
		name: string;
		id?: string;
		label?: string;
		rows?: number;
	} = $props();

	let mode = $state<DescriptionMode>('rich');
	/** Set when this value was refused by the rich editor. */
	let unsafe = $state(false);
	let Pane = $state<Component<Record<string, unknown>> | null>(null);
	let loadFailed = $state(false);
	let ready = $state(false);

	onMount(() => {
		mode = readRichMode(localStorage);
	});

	$effect(() => {
		if (mode !== 'rich' || Pane || loadFailed) return;
		import('./RichMarkdownPane.svelte')
			.then((mod) => (Pane = mod.default as unknown as Component<Record<string, unknown>>))
			.catch(() => {
				loadFailed = true;
				mode = 'markdown';
			});
	});

	function choose(next: DescriptionMode) {
		if (next === mode) return;
		unsafe = false;
		ready = false;
		mode = next;
		try {
			localStorage.setItem(RICH_MODE_STORAGE_KEY, next);
		} catch {
			// private mode: the choice just isn't remembered
		}
	}

	function onUnsafe() {
		unsafe = true;
		mode = 'markdown';
	}

	const seg =
		'min-h-11 px-3 text-xs md:min-h-8 aria-pressed:bg-primary aria-pressed:text-primary-foreground hover:bg-muted aria-pressed:hover:bg-primary';
</script>

<div class="mb-1.5 flex items-center justify-end">
	<div
		class="inline-flex overflow-hidden rounded-md border border-border"
		role="group"
		aria-label={m.cms_editor_mode_label()}
	>
		<button type="button" class={seg} aria-pressed={mode === 'rich'} onclick={() => choose('rich')}>
			{m.cms_editor_mode_rich()}
		</button>
		<button
			type="button"
			class="{seg} border-l border-border"
			aria-pressed={mode === 'markdown'}
			onclick={() => choose('markdown')}
		>
			{m.cms_editor_mode_markdown()}
		</button>
	</div>
</div>

{#if unsafe}
	<p class="mb-1.5 text-xs text-muted-foreground" role="status">{m.cms_editor_rich_unsafe()}</p>
{/if}

{#if mode === 'markdown'}
	<MarkdownEditor {id} {name} {label} {rows} bind:value />
{:else}
	<input type="hidden" {name} {value} />
	<div
		class="overflow-hidden rounded-md border border-input bg-card focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1"
		data-rich-frame
		data-ready={ready ? 'true' : undefined}
	>
		{#if Pane}
			<Pane bind:value {id} {label} {rows} {onUnsafe} onReady={() => (ready = true)} />
		{/if}
		{#if !ready}
			<!-- Stored text, read-only, while the editor loads. -->
			<textarea
				readonly
				tabindex="-1"
				aria-hidden="true"
				{rows}
				class="type-control block w-full resize-none bg-background px-3 py-2 font-mono text-muted-foreground focus:outline-none"
				value={value ?? ''}
			></textarea>
			<span class="sr-only" role="status">{m.cms_editor_rich_loading()}</span>
		{/if}
	</div>
{/if}
