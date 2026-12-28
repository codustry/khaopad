<script lang="ts">
  import { resolve } from "$app/paths";
  import { Page, StatusBadge } from "$lib/components/admin";
  import { adminTitle } from "$lib/components/admin/admin-title";
  import { Banner, Card, EmptyState, Section } from "$lib/components/admin/kit";
  import { getLocale } from "$lib/paraglide/runtime";
  import { formatDateTime } from "$lib/i18n/format";
  import * as m from "$lib/paraglide/messages";
  import type { PageData } from "./$types";

  let { data }: { data: PageData } = $props();

  const paired =
    data.apiKeyConfigured &&
    (data.webhookSecretConfigured || data.inboundSecretConfigured);

  const secrets = $derived([
    {
      name: "TONBAB_INBOUND_SECRET",
      set: data.inboundSecretConfigured,
      missingTone: "neutral" as const,
    },
    {
      name: "TONBAB_WEBHOOK_SECRET",
      set: data.webhookSecretConfigured,
      missingTone: "danger" as const,
    },
    {
      name: "TONBAB_API_KEY",
      set: data.apiKeyConfigured,
      missingTone: "neutral" as const,
    },
  ]);
</script>

<svelte:head><title>{adminTitle(m.cms_connections())}</title></svelte:head>

<Page
  width="narrow"
  title={m.cms_connections()}
  description={m.admin_conn_description()}
  backHref={resolve("/(admin)/admin/settings")}
  backLabel={m.cms_settings()}
>

  <div class="space-y-[var(--admin-space-section)]">
  {#if !data.platformReady}
    <Banner tone="attention">{m.admin_conn_db_unavailable()}</Banner>
  {:else}
    <!-- Live status -->
    <Card title={m.admin_conn_status_heading()} flush>
      <Section>
        <div class="flex items-start justify-between gap-4">
          <div>
            <p class="type-label">{m.admin_conn_pairing()}</p>
            <p class="type-help ink-subdued mt-0.5">
              {m.admin_conn_pairing_help()}
            </p>
          </div>
          {#if paired}
            <StatusBadge status="paired" tone="success" label={m.admin_conn_paired()} class="shrink-0" />
          {:else}
            <StatusBadge status="not_paired" tone="neutral" label={m.admin_conn_not_paired()} class="shrink-0" />
          {/if}
        </div>

        <dl class="type-body grid gap-3 sm:grid-cols-2">
          {#each secrets as secret (secret.name)}
            <div class="flex items-center justify-between gap-2 rounded-md bg-muted/50 px-3 py-2">
              <dt class="type-help break-all font-mono">{secret.name}</dt>
              <dd class="shrink-0">
                {#if secret.set}
                  <StatusBadge status="ok" tone="success" label={m.admin_secrets_status_configured()} />
                {:else}
                  <StatusBadge status="missing" tone={secret.missingTone} label={m.admin_secrets_status_not_set()} />
                {/if}
              </dd>
            </div>
          {/each}
        </dl>
      </Section>

      <Section>
        {#if data.lastSync}
          <p class="type-body">
            {m.admin_conn_last_sync()}
            <span class="font-medium">{data.lastSync.action}</span>
            → {data.lastSync.result}
            {#if data.lastSync.detail}({data.lastSync.detail}){/if}
            <span class="ink-subdued">
              {m.admin_conn_last_sync_at({
                at: formatDateTime(data.lastSync.at, getLocale()),
              })}</span
            >
          </p>
          <p class="type-help ink-subdued">
            {m.admin_conn_processed({ count: data.totalCount })}
            {#if data.errorCount > 0}
              · <span class="ink-critical">{m.admin_conn_errors({ count: data.errorCount })}</span>
            {/if}
          </p>
        {:else}
          <EmptyState size="sm" title={m.admin_conn_no_sync()} description={m.admin_conn_no_sync_hint()} />
        {/if}
      </Section>
    </Card>

    <!-- Pairing guide -->
    <Card title={m.admin_conn_how_heading()}>
      <ol class="type-body list-decimal space-y-3 pl-5">
        <li>{m.admin_conn_step_mint()}</li>
        <li>
          {m.admin_conn_step_paste()}
          <a
            class="underline underline-offset-2"
            href={resolve("/(admin)/admin/settings/secrets")}
            >{m.admin_secrets_title()}</a
          >
          {m.admin_conn_step_paste_after()}
        </li>
        <li>
          {m.admin_conn_step_endpoint()}
          <code class="type-help mt-1 block w-fit max-w-full break-all rounded bg-muted px-2 py-1 font-mono"
            >{data.endpointUrl}</code
          >
        </li>
        <li>
          {m.admin_conn_step_signature()}
          <code class="rounded bg-muted px-1 font-mono">Tonbab-Signature</code>
          {m.admin_conn_step_signature_legacy()}
          <code class="rounded bg-muted px-1 font-mono">X-Tonbab-Signature</code>
          {m.admin_conn_step_signature_after()}
        </li>
      </ol>
      <p class="type-help ink-subdued">
        {m.admin_conn_channel_note()}
        <code class="rounded bg-muted px-1 font-mono">tonbab_pos</code>
        {m.admin_conn_channel_note_after()}
      </p>
    </Card>
  {/if}
  </div>
</Page>
