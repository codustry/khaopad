<script lang="ts">
  import { enhance } from "$app/forms";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import * as m from "$lib/paraglide/messages";
  import { adminBrand } from "$lib/components/admin/admin-title";
  import { getLocale } from "$lib/paraglide/runtime";
  import { formatDateTime } from "$lib/i18n/format";
  import { Page, StatusBadge } from "$lib/components/admin";
  import {
    Banner,
    Button,
    Card,
    Section,
    TextInput,
  } from "$lib/components/admin/kit";
  import { secretGroup, secretHelp, secretLabel } from "./secret-text";
  import type { ActionData, PageData } from "./$types";

  let { data, form }: { data: PageData; form: ActionData } = $props();

  const statusFor = (key: string) => data.statuses.find((s) => s.key === key);
</script>

<svelte:head><title>{m.admin_secrets_title()} — {adminBrand()}</title></svelte:head>

<Page
  width="narrow"
  title={m.admin_secrets_title()}
  description={m.admin_secrets_help()}
  backHref={resolve("/(admin)/admin/settings")}
  backLabel={m.cms_settings()}
>

  <div class="space-y-[var(--admin-space-section)]">
  {#if !data.platformReady}
    <Banner tone="attention">{m.admin_secrets_no_db()}</Banner>
  {:else}
    {#if !data.hasMasterSecret}
      <Banner tone="critical" title={m.admin_secrets_no_master_title()}>
        {m.admin_secrets_no_master_help()}
        <code class="type-help mt-2 block font-mono">npx wrangler secret put BETTER_AUTH_SECRET</code>
      </Banner>
    {/if}

    {#if form?.error}
      <Banner tone="critical">{form.error}</Banner>
    {:else if form?.success}
      <Banner tone="success">
        {form.removed
          ? m.admin_secrets_removed({ key: form.key })
          : m.admin_secrets_saved({ key: form.key })}
      </Banner>
    {/if}

    {#if data.beamHealth}
      {@const h = data.beamHealth}
      <Card
        title={m.admin_secrets_payment_health()}
        description={`Beam Checkout · ${
          h.mode === "live"
            ? m.admin_secrets_mode_live()
            : h.mode === "playground"
              ? m.admin_secrets_mode_playground()
              : m.admin_secrets_mode_custom({ host: h.apiBaseUrl })
        }`}
      >
        {#snippet titleMeta()}
          <StatusBadge
            status={h.configured ? "configured" : "not configured"}
            tone={h.configured ? "success" : "danger"}
            label={h.configured
              ? m.admin_secrets_status_configured()
              : m.admin_secrets_status_not_configured()}
          />
        {/snippet}

        <dl class="type-body grid gap-2 sm:grid-cols-[10rem_1fr]">
          <dt class="ink-subdued">{m.admin_nav_credentials()}</dt>
          <dd>
            {#if h.configured}
              {m.admin_secrets_all_keys_resolve()}
            {:else}
              {#if h.missing.length}
                <span class="block">{m.admin_secrets_not_set_list()} <code class="font-mono">{h.missing.join(", ")}</code></span>
              {/if}
              {#if h.undecryptable.length}
                <span class="ink-critical block">
                  {m.admin_secrets_undecryptable_list()}
                  <code class="font-mono">{h.undecryptable.join(", ")}</code>
                </span>
              {/if}
            {/if}
            {#if h.unread.length}
              <span class="block text-amber-700 dark:text-amber-300">
                {m.admin_secrets_unread_list()}
                <code class="font-mono">{h.unread.join(", ")}</code>
              </span>
            {/if}
          </dd>

          <dt class="ink-subdued">{m.admin_secrets_last_webhook()}</dt>
          <dd>
            {#if h.lastWebhookAt}
              {formatDateTime(h.lastWebhookAt, getLocale())}
            {:else}
              <span class="text-amber-700 dark:text-amber-300">
                {m.admin_secrets_webhook_none_before()}
                <code class="break-all font-mono">{page.url.origin}/api/shop/webhook/beam</code>
                {m.admin_secrets_webhook_none_after()}
              </span>
            {/if}
          </dd>
        </dl>

        <form method="POST" action="?/testBeam" use:enhance class="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="outline" disabled={!h.configured}>
            {m.admin_secrets_test_connection()}
          </Button>
          {#if !h.configured}
            <span class="type-help ink-subdued">{m.admin_secrets_test_needs_keys()}</span>
          {/if}
          {#if form && "beamTest" in form && form.beamTest}
            {#if form.beamTest.ok}
              <span class="type-body ink-success">{m.admin_secrets_beam_ok()}</span>
            {:else}
              <span class="type-body ink-critical">
                {form.beamTest.status === 401 || form.beamTest.status === 403
                  ? m.admin_secrets_beam_rejected()
                  : form.beamTest.status === 0
                    ? m.admin_secrets_beam_unreachable()
                    : m.admin_secrets_beam_http({ status: String(form.beamTest.status) })}
              </span>
            {/if}
          {/if}
        </form>
      </Card>
    {/if}

    <!-- One card per provider, one row per secret. Each secret still saves
         on its own: values are write-only, and a row's Save only ever posts
         that one key, so an empty field can never overwrite a stored
         secret. -->
    {#each data.groups as group (group.name)}
      <Card title={secretGroup(group.name)} flush>
        {#each group.defs as def (def.key)}
          {@const status = statusFor(def.key)}
          <Section class="space-y-3">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <label for={def.key} class="type-label">{secretLabel(def)}</label>
                <span class="type-help ink-subdued ml-1 break-all font-mono">{def.key}</span>
              </div>
              {#if status?.source === "env"}
                <StatusBadge status="env" tone="info" label={m.admin_secrets_status_env()} class="shrink-0" />
              {:else if status?.undecryptable}
                <StatusBadge status="undecryptable" tone="danger" label={m.admin_secrets_status_undecryptable()} class="shrink-0" />
              {:else if status?.configured}
                <StatusBadge status="configured" tone="success" label={m.admin_secrets_status_configured()} class="shrink-0" />
              {:else}
                <StatusBadge status="not_set" tone="neutral" label={m.admin_secrets_status_not_set()} class="shrink-0" />
              {/if}
            </div>

            <div class="-mt-2 space-y-2">
              <p id="{def.key}-help" class="type-help ink-subdued">
                {secretHelp(def)}
                {#if status?.preview}
                  <span class="block">
                    {m.admin_secrets_current()}
                    <span class="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">{status.preview}</span>
                  </span>
                {/if}
              </p>

              {#if status?.undecryptable}
                <p class="type-help ink-critical">{m.admin_secrets_undecryptable_help()}</p>
              {/if}

              {#if status?.source === "env"}
                <p class="type-help ink-subdued">{m.admin_secrets_env_help()}</p>
              {:else}
                <div class="flex flex-wrap items-center gap-2">
                  <form method="POST" action="?/save" use:enhance class="flex min-w-0 flex-1 basis-64 gap-2">
                    <input type="hidden" name="key" value={def.key} />
                    <TextInput
                      id={def.key}
                      name="value"
                      type={def.sensitive ? "password" : "text"}
                      autocomplete="off"
                      required
                      aria-describedby="{def.key}-help"
                      placeholder={status?.configured
                        ? m.admin_secrets_placeholder_replace()
                        : m.admin_secrets_placeholder_paste()}
                      class="min-w-0 flex-1"
                      disabled={!data.hasMasterSecret}
                    />
                    <Button type="submit" variant="outline" disabled={!data.hasMasterSecret}>
                      {m.cms_save()}
                    </Button>
                  </form>
                  {#if status?.configured || status?.undecryptable}
                    <form method="POST" action="?/remove" use:enhance>
                      <input type="hidden" name="key" value={def.key} />
                      <Button type="submit" variant="destructive">
                        {m.admin_secrets_remove()}
                      </Button>
                    </form>
                  {/if}
                </div>
              {/if}
            </div>
          </Section>
        {/each}
      </Card>
    {/each}

    <Card title={m.admin_secrets_cf_only_title()}>
      <p class="type-help ink-subdued">
        <code class="font-mono">BETTER_AUTH_SECRET</code>
        {m.admin_secrets_cf_only_auth()}
      </p>
      <p class="type-help ink-subdued">
        <code class="font-mono">CLOUDFLARE_API_TOKEN</code>
        {m.admin_secrets_cf_only_and()}
        <code class="font-mono">CLOUDFLARE_ACCOUNT_ID</code>
        {m.admin_secrets_cf_only_deploy()}
      </p>
    </Card>
  {/if}
  </div>
</Page>
