#!/usr/bin/env bash
# Local fixture for scripts/admin-touch-audit.mjs (used by CI, and by hand).
#
# Builds a throwaway local D1/R2 (.wrangler/) with the demo catalogue,
# orders, a few media files and a super_admin demo account, so every
# audited screen has real rows and controls to measure. Local only: it
# never touches a remote database.
#
#   bash scripts/admin-touch-audit-setup.sh [port]
#
# Then: pnpm preview --port <port> & pnpm run guard:touch --base http://127.0.0.1:<port>
set -euo pipefail

PORT="${1:-4173}"
export CI=1

# Secrets for the local runtime only. Never reuse this value anywhere.
if [ ! -f .dev.vars ]; then
  printf 'BETTER_AUTH_SECRET=touch-audit-local-only-not-a-secret-0123456789\nBETTER_AUTH_URL=http://127.0.0.1:%s\n' "$PORT" > .dev.vars
fi

# The local D1 name comes from wrangler.toml (sites rename it); D1_DB_NAME overrides.
DB_NAME="${D1_DB_NAME:-$(awk -F'"' '/^database_name[[:space:]]*=/{print $2; exit}' wrangler.toml)}"
DB_NAME="${DB_NAME:-khaopad-db}"
# The seed scripts below read D1_DB_NAME too.
export D1_DB_NAME="$DB_NAME"

pnpm run db:migrate
pnpm run db:seed
pnpm run db:seed:shop
pnpm exec tsx scripts/seed-demo-user.ts --role super_admin
pnpm exec wrangler d1 execute "$DB_NAME" --local \
  --command "INSERT OR REPLACE INTO site_settings (key, value) VALUES ('enabledPlugins', '[\"shop\"]');"

# One promotion (engine v2), so the discounts list renders its v2 row
# (title link, value, "Manage" link) and the audit measures those too.
pnpm exec wrangler d1 execute "$DB_NAME" --local --command "INSERT OR REPLACE INTO shop_discount_codes (id, code, kind, value_percent, active, description, created_at, updated_at, method, engine_version, title, title_localizations_json, type, discount_class, value_json, source, status) VALUES ('dsc_touch_audit_v2', 'AUTO-TOUCHAUDITV2', 'percent', 10, 1, 'Touch audit promotion', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 'automatic', 2, 'Touch audit 10% off', '{\"en\":\"Touch audit 10% off\",\"th\":\"ลด 10% (ตรวจปุ่ม)\"}', 'amount_off_order', 'order', '{\"kind\":\"percent\",\"percent\":10,\"max_discount_satang\":null}', 'admin', 'active');"

# One shipping zone with a weight-tier method (#172), so the audits open
# the zone and method editors. Laos, not Thailand: an e2e run may still
# create a Thailand zone on the same fixture.
pnpm exec wrangler d1 execute "$DB_NAME" --local --command "
INSERT OR REPLACE INTO shop_shipping_zones (id, name, priority, country_codes, created_at, updated_at) VALUES ('layout_audit_zone', 'Laos', 50, '[\"LA\"]', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
INSERT OR REPLACE INTO shop_shipping_methods (id, zone_id, name, rate_type, active, position) VALUES ('layout_audit_method', 'layout_audit_zone', 'Standard', 'weight_bracket', 1, 1);
INSERT OR REPLACE INTO shop_shipping_rates (id, method_id, upper_bound_grams, upper_bound_satang, amount_satang) VALUES ('layout_audit_rate_1', 'layout_audit_method', 1000, NULL, 15000), ('layout_audit_rate_2', 'layout_audit_method', NULL, NULL, 30000);
"

# One page, form, content type + entry and article version, so the
# layout audit (scripts/admin-layout-audit.mjs) can open every detail
# screen under /admin, not only the shop ones.
pnpm exec wrangler d1 execute "$DB_NAME" --local --command "
INSERT OR REPLACE INTO pages (id, slug, template, status, author_id, created_at, updated_at) VALUES ('layout_audit_page', 'layout-audit', 'default', 'draft', (SELECT id FROM users LIMIT 1), '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
INSERT OR REPLACE INTO page_localizations (id, page_id, locale, title, body) VALUES ('layout_audit_page_en', 'layout_audit_page', 'en', 'About us', 'Hello'), ('layout_audit_page_th', 'layout_audit_page', 'th', 'เกี่ยวกับเรา', 'สวัสดี');
INSERT OR REPLACE INTO forms (id, key, label, fields, enabled, created_at, updated_at) VALUES ('layout_audit_form', 'layout-audit', 'Contact', '[{\"name\":\"email\",\"type\":\"email\",\"label\":\"Email\",\"required\":true}]', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
INSERT OR REPLACE INTO collections (id, api_id, kind, labels_json, created_at, updated_at) VALUES ('layout_audit_team', 'layout_audit_team', 'collection', '{\"en\":\"Team\",\"th\":\"ทีม\"}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
INSERT OR REPLACE INTO collection_fields (id, collection_id, api_id, type, labels_json, position, created_at, updated_at) VALUES ('layout_audit_field', 'layout_audit_team', 'name', 'text', '{\"en\":\"Name\",\"th\":\"ชื่อ\"}', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
INSERT OR REPLACE INTO entries (id, collection_id, slug, status, data_json, created_at, updated_at) VALUES ('layout_audit_entry', 'layout_audit_team', 'jane', 'draft', '{\"name\":\"Jane\"}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
INSERT OR REPLACE INTO article_versions (id, article_id, locale, version, title, body, created_at) VALUES ('layout_audit_version', 'seed_article_hello', 'en', 1, 'Hello', 'Earlier body', '2026-01-01T00:00:00.000Z');
"

# Media: a tiny 8×8 JPEG per product slug, enough to render the media grid
# with its per-tile actions.
IMAGES="$(mktemp -d)"
JPEG='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDcooornNj/2Q=='
for slug in canvas-tote-bag celadon-rice-bowl clay-teapot brass-fountain-pen; do
  printf '%s' "$JPEG" | base64 -d > "$IMAGES/$slug.jpg"
done
pnpm run db:seed:media -- --images "$IMAGES"
rm -rf "$IMAGES"
