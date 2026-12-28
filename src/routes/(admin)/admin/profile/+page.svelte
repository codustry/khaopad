<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { localeEndonym } from '$lib/i18n/admin-locale';
	import * as m from '$lib/paraglide/messages';
	import { adminBrand } from '$lib/components/admin/admin-title';
	import { Page } from '$lib/components/admin';
	import {
		Banner,
		Button,
		Card,
		FormField,
		SaveBar,
		Select,
		TextInput
	} from '$lib/components/admin/kit';
	import type { PageData } from './$types';

	type ActionResult = {
		ok?: boolean;
		error?: string;
		changed?: 'password' | 'profile';
	} | null;

	let { data, form }: { data: PageData; form: ActionResult } = $props();

	// Seeded once: `data` only changes after our own save invalidates it,
	// and re-seeding mid-edit would clobber in-progress typing.
	// svelte-ignore state_referenced_locally
	let saved = $state({
		name: data.profile.name,
		image: data.profile.image ?? '',
		adminLocale: data.profile.adminLocale ?? ''
	});
	// svelte-ignore state_referenced_locally
	let name = $state(saved.name);
	// svelte-ignore state_referenced_locally
	let image = $state(saved.image);
	// svelte-ignore state_referenced_locally
	let adminLocale = $state(saved.adminLocale);

	let currentPassword = $state('');
	let newPassword = $state('');
	let confirmPassword = $state('');
	let savingProfile = $state(false);
	let savingPassword = $state(false);

	// Details and language are one form with one SaveBar (ADMIN-KIT).
	// Changing the language redirects to a full page load, so the page
	// renders in the new language.
	const profileDirty = $derived(
		name !== saved.name || image !== saved.image || adminLocale !== saved.adminLocale
	);
	function discardProfile() {
		name = saved.name;
		image = saved.image;
		adminLocale = saved.adminLocale;
	}

	// Convenience only — the action re-checks this. A client-side guard
	// cannot be a security control, it just saves a round trip.
	const mismatch = $derived(
		confirmPassword.length > 0 && newPassword !== confirmPassword
	);
	// Set by the language redirect (a full page load, so the page renders
	// in the newly chosen language).
	const languageSaved = $derived(page.url.searchParams.get('saved') === 'language');

	const canSubmitPassword = $derived(
		currentPassword.length > 0 && newPassword.length >= 8 && !mismatch
	);
</script>

<svelte:head>
	<title>{m.cms_profile()} — {adminBrand()}</title>
</svelte:head>

<Page
	width="narrow"
	title={m.cms_profile()}
	description={m.cms_profile_help()}
>
	<div class="space-y-[var(--admin-space-section)]">
		{#if form?.error}
			<Banner tone="critical">{form.error}</Banner>
		{/if}
		{#if languageSaved && !form}
			<Banner tone="success">{m.cms_profile_language_saved()}</Banner>
		{/if}
		{#if form?.ok}
			<Banner tone="success">
				{form.changed === 'password' ? m.cms_password_changed() : m.cms_profile_saved()}
			</Banner>
		{/if}

		<form
			method="POST"
			action="?/updateProfile"
			class="space-y-[var(--admin-space-section)]"
			use:enhance={() => {
				savingProfile = true;
				return async ({ update, result }) => {
					if (result.type === 'redirect') {
						// Language changed: a full load re-renders every message.
						window.location.assign(result.location);
						return;
					}
					await update({ reset: false });
					savingProfile = false;
					if (result.type === 'success' && (result.data as ActionResult)?.ok) {
						saved = { name, image, adminLocale };
					}
				};
			}}
		>
			<Card title={m.cms_profile_details()}>
				<FormField label={m.cms_profile_name()} id="name" required>
					{#snippet control(a)}
						<TextInput id={a.id} name="name" bind:value={name} required maxlength={120} />
					{/snippet}
				</FormField>

				<FormField label={m.cms_profile_image()} id="image" help={m.cms_profile_image_help()}>
					{#snippet control(a)}
						<TextInput
							id={a.id}
							aria-describedby={a.describedBy}
							name="image"
							bind:value={image}
							placeholder={m.admin_ph_avatar_url()}
						/>
					{/snippet}
				</FormField>

				<!--
					Email is read-only by design: changing it under Better Auth
					requires the `changeEmail` verification flow, and this
					deployment treats transactional email as optional.
				-->
				<FormField label={m.cms_profile_email()} id="email" help={m.cms_profile_email_help()}>
					{#snippet control(a)}
						<TextInput id="email" value={data.profile.email} readonly disabled aria-describedby={a.describedBy} />
					{/snippet}
				</FormField>

				<FormField label={m.cms_profile_role()} id="role">
					{#snippet control(a)}
						<TextInput id={a.id} value={data.profile.role.replace('_', ' ')} readonly disabled class="capitalize" />
					{/snippet}
				</FormField>
			</Card>

			<Card title={m.cms_profile_language()}>
				<FormField
					label={m.cms_profile_language()}
					labelHidden
					id="adminLocale"
					help={m.cms_profile_language_help()}
				>
					{#snippet control(a)}
						<Select id={a.id} aria-describedby={a.describedBy} name="adminLocale" bind:value={adminLocale}>
							<option value="">{m.cms_profile_language_auto()}</option>
							{#each data.adminLocales as locale (locale)}
								<option value={locale} lang={locale}>{localeEndonym(locale)}</option>
							{/each}
						</Select>
					{/snippet}
				</FormField>
			</Card>

			<SaveBar dirty={profileDirty} saving={savingProfile} onDiscard={discardProfile} saveLabel={m.cms_save()} />
		</form>

		<!-- Password: a separate action by nature (it needs the current
		     password), so it keeps its own form and button. -->
		<Card title={m.cms_password()} description={m.cms_password_help()}>
			<form
				method="POST"
				action="?/changePassword"
				class="space-y-[var(--admin-space-stack)]"
				use:enhance={() => {
					savingPassword = true;
					return async ({ update, result }) => {
						await update({ reset: false });
						savingPassword = false;
						if (result.type === 'success') {
							currentPassword = '';
							newPassword = '';
							confirmPassword = '';
						}
					};
				}}
			>
				<FormField label={m.cms_password_current()} id="currentPassword">
					{#snippet control(a)}
						<TextInput
							id={a.id}
							name="currentPassword"
							type="password"
							autocomplete="current-password"
							bind:value={currentPassword}
							required
						/>
					{/snippet}
				</FormField>

				<FormField label={m.cms_password_new()} id="newPassword" help={m.cms_password_new_help()}>
					{#snippet control(a)}
						<TextInput
							id={a.id}
							aria-describedby={a.describedBy}
							name="newPassword"
							type="password"
							autocomplete="new-password"
							minlength={8}
							bind:value={newPassword}
							required
						/>
					{/snippet}
				</FormField>

				<FormField
					label={m.cms_password_confirm()}
					id="confirmPassword"
					error={mismatch ? m.cms_password_mismatch() : null}
				>
					{#snippet control(a)}
						<TextInput
							id={a.id}
							aria-describedby={a.describedBy}
							aria-invalid={a.invalid}
							name="confirmPassword"
							type="password"
							autocomplete="new-password"
							bind:value={confirmPassword}
							required
						/>
					{/snippet}
				</FormField>

				<Button type="submit" variant="outline" disabled={savingPassword || !canSubmitPassword}>
					{m.cms_password_change_action()}
				</Button>
			</form>
		</Card>
	</div>
</Page>
