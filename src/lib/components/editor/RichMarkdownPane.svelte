<script lang="ts">
	/**
	 * The rich (WYSIWYG) pane. Loaded with `import()` by RichMarkdownEditor,
	 * so Tiptap/ProseMirror is a separate chunk that only an admin editing
	 * a description downloads, and never runs on the server.
	 *
	 * Reads and writes Markdown (see rich-markdown.ts for the contract):
	 *  - the value is written back only when a transaction changes the
	 *    document, so opening a product never rewrites its description;
	 *  - a value the editor can't represent losslessly is refused up front
	 *    (`onUnsafe`), and the wrapper keeps the field in Markdown.
	 *
	 * Thai input: ProseMirror owns IME composition. The only thing that
	 * could break it is replacing the document mid-composition, so outside
	 * changes to `value` wait until composition ends.
	 */
	import { onMount } from 'svelte';
	import * as m from '$lib/paraglide/messages';
	import type { Editor } from '@tiptap/core';
	import {
		Bold,
		Heading2,
		Heading3,
		ImagePlus,
		Italic,
		Link as LinkIcon,
		List,
		ListOrdered,
		Quote,
		Redo2,
		Table as TableIcon,
		Undo2
	} from '@lucide/svelte';
	import MediaPicker from './MediaPicker.svelte';
	import type { MediaRecord } from '$lib/server/media/types';

	let {
		value = $bindable(''),
		id,
		label,
		rows = 8,
		onUnsafe,
		onReady
	}: {
		value?: string;
		id?: string;
		label?: string;
		rows?: number;
		/** The value would not survive the editor unchanged: use Markdown. */
		onUnsafe?: () => void;
		onReady?: () => void;
	} = $props();

	let host = $state<HTMLDivElement | null>(null);
	let editor = $state<Editor | null>(null);
	/** Bumped on every transaction so the toolbar's pressed states refresh. */
	let version = $state(0);
	/** The last Markdown this pane emitted (or accepted), to tell outside edits apart. */
	let lastValue = value;
	let pickerOpen = $state(false);
	let linkOpen = $state(false);
	let linkUrl = $state('');

	onMount(() => {
		let destroyed = false;
		let instance: Editor | null = null;
		(async () => {
			const [{ Editor }, rich] = await Promise.all([
				import('@tiptap/core'),
				import('./rich-markdown')
			]);
			if (destroyed || !host) return;
			if (!rich.isRichSafe(value ?? '')) {
				onUnsafe?.();
				return;
			}
			instance = new Editor({
				element: host,
				extensions: rich.editorExtensions(),
				content: value ?? '',
				contentType: 'markdown',
				editorProps: {
					attributes: {
						...(id ? { id } : {}),
						...(label ? { 'aria-label': label } : {}),
						role: 'textbox',
						'aria-multiline': 'true',
						class:
							'prose prose-sm max-w-none dark:prose-invert px-3 py-2 focus:outline-none type-control'
					},
					transformPastedHTML: rich.cleanPastedHtml
				},
				onTransaction: () => {
					version += 1;
				},
				onUpdate: ({ editor: ed }) => {
					// Only document changes reach here; selection moves don't.
					const md = ed.getMarkdown();
					lastValue = md;
					value = md;
				}
			});
			editor = instance;
			onReady?.();
		})();
		return () => {
			destroyed = true;
			instance?.destroy();
			editor = null;
		};
	});

	// Outside changes (Discard, a restored draft): load them, but never in
	// the middle of an IME composition.
	$effect(() => {
		const next = value ?? '';
		const ed = editor;
		if (!ed || next === lastValue) return;
		const apply = () => {
			lastValue = next;
			ed.commands.setContent(next, { contentType: 'markdown', emitUpdate: false });
		};
		if (ed.view.composing) {
			const dom = ed.view.dom;
			const once = () => {
				dom.removeEventListener('compositionend', once);
				queueMicrotask(apply);
			};
			dom.addEventListener('compositionend', once);
		} else {
			apply();
		}
	});

	const active = (name: string, attrs?: Record<string, unknown>) => {
		void version;
		return editor?.isActive(name, attrs) ?? false;
	};
	const can = (fn: (e: Editor) => boolean) => {
		void version;
		return editor ? fn(editor) : false;
	};

	function openLink() {
		if (!editor) return;
		linkUrl = (editor.getAttributes('link').href as string | undefined) ?? '';
		linkOpen = true;
	}

	function applyLink(e: SubmitEvent) {
		e.preventDefault();
		if (!editor) return;
		const href = linkUrl.trim();
		const chain = editor.chain().focus().extendMarkRange('link');
		if (href) chain.setLink({ href }).run();
		else chain.unsetLink().run();
		linkOpen = false;
	}

	function removeLink() {
		editor?.chain().focus().extendMarkRange('link').unsetLink().run();
		linkOpen = false;
	}

	function onMediaPicked(media: MediaRecord) {
		if (!editor) return;
		const alt = media.altText || media.filename;
		const src = `/api/media/${media.id}`;
		if (media.mimeType.startsWith('image/')) {
			editor.chain().focus().setImage({ src, alt }).run();
		} else {
			editor
				.chain()
				.focus()
				.insertContent({ type: 'text', text: alt, marks: [{ type: 'link', attrs: { href: src } }] })
				.run();
		}
	}

	const btn =
		'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded px-2 py-1 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 md:min-h-9 md:min-w-9 aria-pressed:bg-primary/10 aria-pressed:text-primary';
</script>

{#snippet tool(labelText: string, pressed: boolean | undefined, run: () => void, Icon: typeof Bold, disabled = false)}
	<button
		type="button"
		class={btn}
		title={labelText}
		aria-label={labelText}
		aria-pressed={pressed}
		{disabled}
		onmousedown={(e) => e.preventDefault()}
		onclick={run}
	>
		<Icon class="h-4 w-4" aria-hidden="true" />
	</button>
{/snippet}

<!-- One toolbar row; on a phone it scrolls sideways instead of wrapping,
     so the text stays near the top of the screen. -->
<div
	class="flex items-center gap-0.5 overflow-x-auto border-b border-border bg-muted/30 px-2 py-1.5 [scrollbar-width:thin]"
	role="toolbar"
	aria-label={m.cms_editor_toolbar()}
	data-rich-toolbar
>
	{@render tool(m.cms_editor_btn_bold(), active('bold'), () => editor?.chain().focus().toggleBold().run(), Bold, !editor)}
	{@render tool(m.cms_editor_btn_italic(), active('italic'), () => editor?.chain().focus().toggleItalic().run(), Italic, !editor)}
	<span class="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true"></span>
	{@render tool(m.cms_editor_btn_h2(), active('heading', { level: 2 }), () => editor?.chain().focus().toggleHeading({ level: 2 }).run(), Heading2, !editor)}
	{@render tool(m.cms_editor_btn_h3(), active('heading', { level: 3 }), () => editor?.chain().focus().toggleHeading({ level: 3 }).run(), Heading3, !editor)}
	<span class="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true"></span>
	{@render tool(m.cms_editor_btn_ul(), active('bulletList'), () => editor?.chain().focus().toggleBulletList().run(), List, !editor)}
	{@render tool(m.cms_editor_btn_ol(), active('orderedList'), () => editor?.chain().focus().toggleOrderedList().run(), ListOrdered, !editor)}
	{@render tool(m.cms_editor_btn_quote(), active('blockquote'), () => editor?.chain().focus().toggleBlockquote().run(), Quote, !editor)}
	<span class="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true"></span>
	{@render tool(m.cms_editor_btn_link(), active('link'), openLink, LinkIcon, !editor)}
	{@render tool(m.cms_editor_btn_image(), undefined, () => (pickerOpen = true), ImagePlus, !editor)}
	{@render tool(
		m.cms_editor_btn_table(),
		active('table'),
		() => editor?.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run(),
		TableIcon,
		!editor || active('table')
	)}
	<span class="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true"></span>
	{@render tool(m.cms_editor_btn_undo(), undefined, () => editor?.chain().focus().undo().run(), Undo2, !can((e) => e.can().undo()))}
	{@render tool(m.cms_editor_btn_redo(), undefined, () => editor?.chain().focus().redo().run(), Redo2, !can((e) => e.can().redo()))}
</div>

{#if linkOpen}
	<form class="flex flex-wrap items-center gap-2 border-b border-border px-2 py-2" onsubmit={applyLink}>
		<label class="sr-only" for="{id ?? 'rich'}-link-url">{m.cms_editor_link_url()}</label>
		<input
			id="{id ?? 'rich'}-link-url"
			type="url"
			inputmode="url"
			bind:value={linkUrl}
			placeholder="https://"
			class="type-control min-h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 md:min-h-9"
		/>
		<button type="submit" class="min-h-11 rounded-md bg-primary px-3 text-sm text-primary-foreground md:min-h-9">
			{m.cms_editor_link_apply()}
		</button>
		{#if active('link')}
			<button type="button" class="min-h-11 rounded-md border border-border px-3 text-sm md:min-h-9" onclick={removeLink}>
				{m.cms_editor_link_remove()}
			</button>
		{/if}
		<button type="button" class="min-h-11 rounded-md px-3 text-sm hover:bg-muted md:min-h-9" onclick={() => (linkOpen = false)}>
			{m.cms_cancel()}
		</button>
	</form>
{/if}

<div
	bind:this={host}
	class="bg-background [&_.ProseMirror]:min-h-[var(--rich-min-h)] [&_.ProseMirror_img]:max-w-full [&_.ProseMirror_table]:w-full"
	style="--rich-min-h: {rows * 1.5}rem"
	data-rich-editor
></div>

<MediaPicker bind:open={pickerOpen} onSelect={onMediaPicked} />
