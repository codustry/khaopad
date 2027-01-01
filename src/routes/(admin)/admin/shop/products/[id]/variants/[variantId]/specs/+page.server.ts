/**
 * /admin/shop/products/[id]/variants/[variantId]/specs — one variant's
 * own spec values (#386).
 *
 * A variant follows its product: same spec family, and the product's
 * value for every spec it leaves unset. This page only stores what is
 * different on this variant. Removing a value goes back to the product's.
 *
 * Specs are the store's own data (Tonbab does not sync them), so this
 * page stays editable on a synced product.
 */
import { error, fail, redirect } from "@sveltejs/kit";
import { hasRole } from "$lib/server/auth/permissions";
import { logAudit } from "$lib/server/audit";
import { ShopService } from "$plugins/shop/service";
import * as m from "$lib/paraglide/messages";
import { getLocale } from "$lib/paraglide/runtime";
import { localizedTitle } from "$lib/i18n/localized-title";
import { createAttributeService } from "$lib/server/content/attributes";
import { loadSpecPanel } from "$lib/server/content/attributes/panel";
import {
  removeSpecValueFromForm,
  setSpecValueFromForm,
  type SpecActionResult,
} from "$lib/server/content/attributes/spec-actions";
import type { Actions, PageServerLoad } from "./$types";

async function findVariant(
  d1: D1Database,
  productId: string,
  variantId: string,
) {
  const product = await new ShopService(d1).getProduct(productId);
  const variant = product?.variants.find((v) => v.id === variantId);
  return product && variant ? { product, variant } : null;
}

export const load: PageServerLoad = async ({ locals, platform, params }) => {
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "editor")) {
    throw error(
      403,
      "Only editors, admins and super admins can access this area.",
    );
  }
  const env = platform?.env;
  if (!env) throw error(503, "Platform not ready");
  const found = await findVariant(env.DB, params.id, params.variantId);
  if (!found) throw error(404, "Variant not found");
  const service = createAttributeService(env);
  // The variant's declared family is its product's effective family.
  const declared = await service.declaredFamilyFor(
    "shop_variant",
    params.variantId,
  );
  const spec = await loadSpecPanel(service, {
    entityType: "shop_variant",
    entityId: params.variantId,
    declaredFamilyKey: declared,
    locale: getLocale(),
    inheritFrom: { entityType: "shop_product", entityId: params.id },
  });
  return {
    productId: found.product.id,
    productTitle:
      localizedTitle(found.product.localizations, getLocale()) ??
      found.product.slug,
    variant: {
      id: found.variant.id,
      title: found.variant.titleCached,
      sku: found.variant.sku,
    },
    spec,
    supportedLocales: (env.SUPPORTED_LOCALES ?? "en,th")
      .split(",")
      .map((l: string) => l.trim())
      .filter(Boolean),
  };
};

/** Auth, the variant check and the audit row around one spec action. */
async function specAction(
  event: Parameters<Actions[string]>[0],
  run: (
    service: ReturnType<typeof createAttributeService>,
    entityType: string,
    entityId: string,
    fd: FormData,
  ) => Promise<SpecActionResult>,
  success: () => string,
) {
  const { locals, platform, params, request } = event;
  if (!locals.user) throw redirect(302, "/admin/login");
  if (!hasRole(locals.user, "editor")) {
    return fail(403, { specError: "Forbidden" });
  }
  const env = platform?.env;
  if (!env) return fail(503, { specError: "Platform not ready" });
  if (!(await findVariant(env.DB, params.id, params.variantId))) {
    return fail(404, { specError: "Variant not found" });
  }
  const result = await run(
    createAttributeService(env),
    "shop_variant",
    params.variantId,
    await request.formData(),
  );
  if (!result.ok) return fail(400, { specError: result.error });
  await logAudit(env.DB, locals.user.id, "product.updated", params.id, {
    change: "variant_specs",
    variantId: params.variantId,
    ...result.audit,
  });
  return { specSuccess: success() };
}

/**
 * The spec panel's value actions. No `setSpecFamily`: a variant always
 * follows its product's family.
 */
export const actions: Actions = {
  setSpecValue: (event) =>
    specAction(event, setSpecValueFromForm, m.shop_spec_value_saved),
  removeSpecValue: (event) =>
    specAction(event, removeSpecValueFromForm, m.shop_spec_value_removed),
};
