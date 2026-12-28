# Shopify gap analysis v3: reference screenshots

Taken on 2026-12-28 for #363 and its follow-ups (#364–#369).

- `khaopad/`: Khao Pad `main` (5.1 plus the 5.2 work so far), run locally with the demo shop seed (fake data). Desktop is 1211 px wide; mobile is 375 px.
- `shopify/`: a live Shopify admin. Desktop is 1400 px; mobile is about 606 px (Chrome's minimum window width, already below Shopify's tablet breakpoint). Orders, order detail and customer screens are left out on purpose, because they show real buyers' data.

| Screen | Khao Pad | Shopify | Issue |
|---|---|---|---|
| Home (store) | `khaopad/desktop-home-store-bug-364.jpg`, `khaopad/mobile-home-store-bug-364.jpg` | `shopify/desktop-home.jpg`, `shopify/mobile-home.jpg` | #364 |
| Products list | `khaopad/desktop-products-list.jpg`, `khaopad/mobile-products-list.jpg` | `shopify/desktop-products-list.jpg`, `shopify/mobile-products-list.jpg` | #365 |
| Orders list + metric strip | `khaopad/desktop-orders-list.jpg`, `khaopad/mobile-orders-list.jpg` | `shopify/desktop-orders-metric-strip.png` | #365 |
| Order detail | `khaopad/desktop-order-detail-top.jpg`, `khaopad/desktop-order-detail-timeline-empty.jpg`, `khaopad/mobile-order-detail.jpg` | (not included) | #366 |
| Product editor | `khaopad/desktop-product-editor.jpg`, `khaopad/mobile-product-editor-split.jpg` | `shopify/desktop-product-editor.jpg` | #366, #367 |
| Site type / features | `khaopad/desktop-settings-site-type-card.jpg`, `khaopad/desktop-settings-features.jpg`, `khaopad/mobile-settings-save-bar.jpg` | | #366 |
| Analytics | | `shopify/desktop-analytics.jpg` | #364, #368 |

These are reference images only, not a spec. The design system is `docs/ADMIN-KIT.md`, and the live component catalogue is `/admin/kit`.
