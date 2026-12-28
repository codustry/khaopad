<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '$lib/components/admin/kit';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { Card, CardContent } from '$lib/components/ui';
	import { Page, Card as KitCard, toast } from '$lib/components/admin';
	import LoadState from '$lib/components/admin/LoadState.svelte';
	import { Copy } from '@lucide/svelte';

	let {
		data
	}: {
		data: {
			grants: Array<{
				id: string;
				clientName: string;
				userName: string;
				scopes: string[];
				createdAt: string;
				lastUsedAt: string | null;
				callCount: number;
			}>;
			mcpUrl: string;
			showUser: boolean;
		};
	} = $props();

	async function copyUrl() {
		try {
			await navigator.clipboard.writeText(data.mcpUrl);
			toast.success(m.admin_copied());
		} catch {
			toast.error(m.cms_media_copy_failed());
		}
	}
</script>

<svelte:head>
	<title>{m.mcp_connected_apps()} — {adminBrand()}</title>
</svelte:head>

<Page width="wide" title={m.mcp_connected_apps()} description={m.mcp_connected_apps_help()}>
	<div class="space-y-[var(--admin-space-section)]">
	<KitCard title={m.mcp_url_label()} description={m.mcp_url_help()}>
		<div class="flex items-center gap-2">
			<code class="type-body min-w-0 flex-1 break-all rounded-[var(--admin-radius-control)] bg-muted px-3 py-2 font-mono">{data.mcpUrl}</code>
			<Button type="button" variant="outline" onclick={copyUrl}>
				<Copy aria-hidden="true" />
				{m.mcp_url_copy()}
			</Button>
		</div>
	</KitCard>

	{#if data.grants.length === 0}
		<LoadState count={0} emptyTitle={m.mcp_connected_apps_empty()} emptyDescription={m.mcp_connected_apps_empty_body()} />
	{:else}
		<ul class="space-y-2">
			{#each data.grants as g (g.id)}
				<li>
					<Card>
						<CardContent class="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
							<div class="min-w-0 text-sm">
								<p class="font-medium break-words">{g.clientName}</p>
								<p class="text-muted-foreground">
									{#if data.showUser}{g.userName} · {/if}{g.scopes.join(', ')} · {m.mcp_last_used()}:
									{g.lastUsedAt ? new Date(g.lastUsedAt).toLocaleString() : m.mcp_never()} · {g.callCount}
								</p>
							</div>
							<form method="POST" action="?/revoke" use:enhance>
								<input type="hidden" name="id" value={g.id} />
								<Button type="submit" variant="outline" class="min-h-11 w-full sm:w-auto">{m.mcp_disconnect()}</Button>
							</form>
						</CardContent>
					</Card>
				</li>
			{/each}
		</ul>
	{/if}
	</div>
</Page>
