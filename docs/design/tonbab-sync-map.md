# Khao Pad ↔ Tonbab sync map

Design doc for [#369](https://github.com/codustry/khaopad/issues/369).
Part of [#363](https://github.com/codustry/khaopad/issues/363). Builds
on the stand-alone stock epic
[#368](https://github.com/codustry/khaopad/issues/368).

Status: proposal. Nothing here is built unless the text says it exists
and names the file.

Related docs:

- [Connectors](../connectors.md): manifests, installs, sync jobs.
- [Tonbab commerce sync](../tonbab-sync.md): pairing, POS push,
  signatures.
- [Product sync contract](../../contracts/connectors/product-sync.md):
  field-level ownership for products.
- [Promotions contract](../../contracts/connectors/promotions.md):
  Tonbab as promotion master, cross-channel codes.
- [Admin API](../admin-api.md): the endpoints Tonbab calls.

## 1. Why

Many shop concepts exist in both products. Khao Pad is the web store.
Tonbab is a Thai ERP: products, stock, purchasing, sales and CRM. A
merchant who uses both should not type the same thing twice. This doc
says, per concept, who owns it when the two are paired, which way data
flows, and what happens when they are paired or unpaired.

## 2. Ground rules

1. **Khao Pad works fully stand-alone.** This is the default. Every
   concept below exists in Khao Pad first. Nothing requires Tonbab.
2. **Pairing is optional.** It decides who owns each concept group and
   turns on sync for that group.
3. **One ownership switch per concept group**, not one global "Tonbab
   mode". The groups are catalogue, stock, purchasing, customers and
   orders (§4).
4. **The owner wins.** The other side's UI for that concept is
   read-only and shows a "Managed in Tonbab" badge with a link. The
   Admin API and MCP refuse writes from anyone but the owner with
   409 `conflict`.
5. **Unpairing keeps everything.** Synced rows stay, marked with their
   source. They become editable in Khao Pad. History is never deleted or
   rewritten.
6. **Each sync lands after its stand-alone feature.** No sync code for a
   concept that Khao Pad cannot yet manage on its own.
7. **Same words on both sides.** Location = warehouse. Reason codes and
   purchase-order statuses map one to one (§5).

## 3. What exists today

Facts from the code on `main`, so the rest of the doc has a baseline.

| Piece                                      | Where                                                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tonbab connector manifest and capabilities | `src/lib/server/connectors/builtin.ts` (`tonbabConnector`)                                                                                                                     |
| Pairing code, activate, deactivate, health | `src/lib/server/connectors/tonbab.ts` (`createTonbabPairing`, `activateConnector`, `deactivateConnector`, `connectorHealthReport`)                                             |
| Stock owner rule                           | `stockOwner()` in `src/lib/server/connectors/tonbab.ts`                                                                                                                        |
| Stock writes from Tonbab                   | `PUT /api/v1/admin/inventory/{sku}` and bulk `PUT /api/v1/admin/inventory`: `applyStock`, `applyStockBulk` in `src/lib/server/admin-api/stock.ts`                              |
| Absolute set with `observed_at` guard      | `setOnHand()` in `src/lib/server/admin-api/catalog.ts`                                                                                                                         |
| Product push from Tonbab                   | `POST /api/connectors/tonbab/products` → `processProductPush()` in `src/lib/server/connectors/product-sync/engine.ts`                                                          |
| Field ownership for products               | `planProductWrites()`, `tonbabOwnedFields()` in `src/lib/server/connectors/product-sync/ownership.ts`                                                                          |
| Product link tables                        | `drizzle/0062_connector_product_sync.sql` (`connector_products`, `connector_variant_links`, `connector_media`)                                                                 |
| POS push from Tonbab                       | `POST /api/sync/tonbab` → `processTonbabSync()` in `src/lib/server/sync/tonbab.ts`                                                                                             |
| External order identity                    | `drizzle/0030_commerce_network_sync.sql` (`shop_orders.external_source`, `external_id`, partial unique index, `sync_log`)                                                      |
| Replay-safe POS line ids                   | `drizzle/0031_external_order_item_identity.sql`, `externalOrderItemId()` in `src/plugins/shop/order-service.ts`                                                                |
| Web order events out                       | `OrderService.emit()` in `src/plugins/shop/order-service.ts`; thin `event_v1` body in `src/lib/server/webhooks/event-v1.ts`                                                    |
| Durable webhook delivery                   | `webhook_deliveries` (migration `0043`), `src/lib/server/webhooks/index.ts`, drained by `/api/webhooks/cron/retry`                                                             |
| Durable connector jobs                     | `sync_jobs`, `src/lib/server/connectors/jobs.ts` (`enqueueJob`, `drainSyncJobs`)                                                                                               |
| Fulfilment from Tonbab                     | `POST /api/v1/admin/orders/{id}/fulfillments` → `fulfilOrder()` in `src/lib/server/admin-api/fulfillments.ts`                                                                  |
| Admin API idempotency                      | `Idempotency-Key` header, `withIdempotency()` in `src/lib/server/admin-api/idempotency.ts`                                                                                     |
| Khao Pad → Tonbab calls with idempotency   | `src/lib/server/connectors/tonbab-promotions.ts` (`idempotencyKey`, `reserveIdempotencyKey`)                                                                                   |
| Reconcile by asking the other side         | `reconcilePendingBeamOrders()` in `src/plugins/shop/beam-reconcile.server.ts`, called by `/api/shop/cron/sweep`; `sweepCentralCommits()` in `src/plugins/shop/central-jobs.ts` |
| Stock functions                            | `reserveVariant`, `releaseVariant`, `commitVariantSale`, `deductVariantOnHand`, `restoreVariantOnHand` in `src/plugins/shop/inventory.ts`                                      |
| Refund ledger                              | `shop_order_adjustments` (`idempotency_key`), `OrderService.recordRefund()`                                                                                                    |
| Returns                                    | `shop_returns`, `OrderService.requestReturn()`, `transitionReturn()`                                                                                                           |
| Fulfilments                                | `shop_fulfillments` (carrier, tracking number), `OrderService.markFulfilled()`, `markDelivered()`                                                                              |
| Customers list                             | `src/lib/server/shop/admin-customers.ts` (read model, keyed by normalised email, no table)                                                                                     |
| Tax invoice request                        | checkout block in `src/plugins/shop/checkout-extensions.ts`; exposed as `tax_invoice_request` in `src/lib/server/admin-api/orders.ts`                                          |

Not built yet, planned in #368: `shop_inventory_movements` and
`applyMovement()`, `shop_locations`, `shop_suppliers`,
`shop_purchase_orders`, transfers, stock counts, reorder points.

## 4. Ownership switches

### 4.1 Groups

| Group      | Concepts                                                           | Switch                                               | Owner when the switch is on               |
| ---------- | ------------------------------------------------------------------ | ---------------------------------------------------- | ----------------------------------------- |
| catalogue  | products, variants, SKU, price                                     | capability `products.sync` (exists) + `priceOwner`   | Tonbab, field by field (§6.1)             |
| stock      | stock levels, movements, locations, transfers, stock counts        | capability `inventory.sync` (exists, `stockOwner()`) | Tonbab                                    |
| purchasing | suppliers, purchase orders, receiving                              | capability `purchasing.sync` (planned)               | Tonbab. Needs stock owned by Tonbab too.  |
| customers  | customer profiles                                                  | capability `customers.sync` (planned)                | Khao Pad creates, Tonbab enriches (§6.11) |
| orders     | web orders, POS sales, refunds and returns, tax invoice, shipments | `orders.export`, `orders.import`, `accounting.post`  | per order: the channel that took the sale |

The capabilities are the switches because they already exist per
install (`connectors.capabilities`), already show on the connector page
with on/off toggles, and changes are already audited (`connector.update`). Only two
of them gate behaviour today (see §13).

### 4.2 One helper instead of `stockOwner()`

Generalise `stockOwner()` to one function:

```ts
type ConceptGroup =
  | "catalogue"
  | "stock"
  | "purchasing"
  | "customers"
  | "orders";

// null = Khao Pad owns it.
conceptOwner(d1, group): Promise<{
  connectorId: string;
  apiKeyId: string | null;
  name: string;
} | null>;
```

- `stockOwner(d1)` stays as a thin alias for `conceptOwner(d1, "stock")`
  so current callers keep working (`src/lib/server/admin-api/stock.ts`,
  `src/lib/server/mcp/write-tools.ts`, `src/lib/server/shop/product-csv.ts`,
  `src/routes/(admin)/admin/shop/products/[id]/+page.server.ts`,
  `src/routes/(admin)/admin/shop/products/import-csv/+page.server.ts`).
- One rule for which connector states own a group. Today they differ:
  `stockOwner()` counts `active` and `paused`; `productSyncEnabled()`
  counts `active`, `paused` and `error`. See open decision 1.
- Dependencies are checked when a switch is turned on: `purchasing`
  needs `stock`. Turning `stock` off while `purchasing` is on is refused
  with a message that says why.
- Every UI that edits a concept calls `conceptOwner()` in its load and
  action. When it returns an owner, the form is replaced by the shared
  badge `admin_apps_stock_managed_in` ("Managed in {name}",
  `messages/en.json`, `messages/th.json`), renamed to a neutral key and
  reused for every group.

### 4.3 Who can write while Tonbab owns a group

- The connector's own API key (`owner.apiKeyId`) may write. That is how
  Tonbab pushes.
- Admin UI, other API keys and MCP get 409 `conflict` with
  `details.<group>_owner: "tonbab"`, like `applyStock()` does today with
  `stock_owner`.
- Reads are never blocked.

## 5. Shared vocabulary

| Khao Pad term                             | Tonbab term                       | Notes                                                                                                                                                                                                                |
| ----------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| location (`shop_locations`, planned #368) | warehouse                         | Today only `location_id = 'default'` exists (`DEFAULT_LOCATION` in `catalog.ts`).                                                                                                                                    |
| movement reason                           | movement type / adjustment reason | #368 reasons: `sale`, `return`, `refund_restock`, `adjust_received`, `adjust_correction`, `adjust_damaged`, `adjust_theft`, `adjust_lost`, `count`, `transfer_out`, `transfer_in`, `po_receive`, `pos_sale`, `sync`. |
| purchase order status                     | purchase order status             | `draft`, `ordered`, `partial`, `received`, `closed`, `cancelled` (#368).                                                                                                                                             |
| transfer status                           | transfer status                   | `draft`, `in_transit`, `received` (#368).                                                                                                                                                                            |
| supplier                                  | contact of type supplier          | Thai tax ID + branch on both.                                                                                                                                                                                        |
| fulfilment                                | shipment                          | Carrier ids from `src/plugins/shop/carriers.ts`.                                                                                                                                                                     |
| refund (adjustment)                       | credit note                       |                                                                                                                                                                                                                      |

A Tonbab reason that has no Khao Pad match arrives as `sync` with the
Tonbab reason kept in the movement note. Khao Pad never invents a local
reason for a Tonbab change.

## 6. Concept by concept

Each concept uses the same fields:

- **Owner when paired** and **direction**.
- **Match keys**: how a Khao Pad row and a Tonbab row are paired up.
- **Conflict rule**.
- **On pair** and **on unpair**.
- **Idempotency**: what makes a retry safe.
- **Code today**.

Common identity rule for every synced row: store `external_source`
(`'tonbab'`) and `external_id` (Tonbab's id) on the row or in a link
table, with a unique index on (`external_source`, `external_id`) where
the source is not null. This is the pattern `0030` set for orders.
Rows created locally leave both null.

### 6.1 Products, variants, SKU, price (catalogue)

| Field             | Design                                                                                                                                                                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Owner when paired | Field by field. Tonbab: SKU, barcode, variants/options, weight, cost, brand, and the regular price while `priceOwner = "tonbab"` (default). Khao Pad: web title/description (unless "keep in sync" is on), SEO, images, collections, publish status, compare-at price, promotions, slug.                                                         |
| Direction         | Tonbab → Khao Pad by push. Tonbab reads Khao Pad's fields through `GET /api/v1/admin/products`.                                                                                                                                                                                                                                                  |
| Match keys        | `tonbab_product_id` → `connector_products`; `tonbab_variant_id` → `connector_variant_links`. First sight: by SKU (`matchBySku()`). After that the link follows the variant, so a SKU renamed in Tonbab stays on the same variant.                                                                                                                |
| Conflict rule     | The owner of the field wins. `planProductWrites()` never plans a Khao Pad field. The editor locks exactly `productSyncInfo().lockedFields`. A VAT basis mismatch skips the price with `price_vat_mode_mismatch`.                                                                                                                                 |
| On pair           | `products.sync` starts off (`createTonbabPairing()`). An admin reviews settings and turns it on. Each push links by SKU. Unmatched Tonbab products become drafts (`autoCreateDrafts`) or stay staged. Unmatched Khao Pad products are untouched and stay Khao Pad only. `SKU_CONFLICT` and `SKU_TAKEN` are per-item errors for the admin to fix. |
| On unpair         | Already built. Link rows stay. `productSyncInfo()` only locks fields while the paired connector has `products.sync` on, so every field becomes editable. The "Synced from Tonbab" card keeps the history.                                                                                                                                        |
| Idempotency       | `revision` per Tonbab product: lower is `stale_revision`, equal is `unchanged`. Images dedupe on `connector_media` (id and sha256).                                                                                                                                                                                                              |
| Code today        | `src/lib/server/connectors/product-sync/` (`engine.ts`, `ownership.ts`, `contract.ts`, `images.ts`, `schema.ts`), `src/routes/api/connectors/tonbab/products/+server.ts`, `src/routes/(admin)/admin/shop/products/ProductSyncCard.svelte`.                                                                                                       |

Gap: re-pairing. See §9.3.

### 6.2 Stock levels (stock)

| Field             | Design                                                                                                                                                                                                                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner when paired | Tonbab, for every variant that has a SKU (`stockOwner()`). Variants without a SKU stay Khao Pad's. `reserved` (checkout holds) is always Khao Pad's: only Khao Pad knows its carts.                                                                                                     |
| Direction         | Tonbab → Khao Pad: absolute `on_hand` per SKU with `observed_at`. Khao Pad → Tonbab: web sales travel as orders (§6.9), not as stock events.                                                                                                                                            |
| Match keys        | SKU (unique on `shop_product_variants.sku`). Location: `'default'` today; Tonbab warehouse id once locations exist (§6.4).                                                                                                                                                              |
| Conflict rule     | Owner wins. Non-owner writes get 409 with `stock_owner`. Among Tonbab's own writes, newest `observed_at` wins (`setOnHand()` does the check and the write in one statement).                                                                                                            |
| On pair           | Tonbab sends every SKU's level once (initial reconcile, §9.1). Each change lands as a `sync` movement (planned #368). SKUs Tonbab does not know keep their Khao Pad level and are listed as "not in Tonbab" on the reconcile report.                                                    |
| On unpair         | `stockOwner()` returns null. Levels stay at the last synced value. The adjust form comes back. Past `sync` movements stay.                                                                                                                                                              |
| Idempotency       | `observed_at` guard; `Idempotency-Key` on every PUT; `source_ref` (e.g. `tonbab:mv_…`) is audited today and becomes the movement's `ref_id` with a unique index (planned).                                                                                                              |
| Code today        | `src/lib/server/admin-api/stock.ts`, `setOnHand()` in `src/lib/server/admin-api/catalog.ts`, `src/routes/api/v1/admin/inventory/`, refusal in `src/routes/(admin)/admin/shop/products/[id]/+page.server.ts`, `src/lib/server/mcp/write-tools.ts`, `src/lib/server/shop/product-csv.ts`. |

Known drift: a paid POS push deducts local `on_hand`
(`deductVariantOnHand()` in `processUpsert`, `src/lib/server/sync/tonbab.ts`)
even while Tonbab owns stock. If Tonbab's level push already counted
that sale, Khao Pad is short until the next push. The same window
exists for web sales that Tonbab has not booked yet. See open
decision 3.

### 6.3 Stock movements / history (stock)

| Field             | Design                                                                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Owner when paired | Tonbab, for stock it owns. Sales that happen in Khao Pad still write their own rows (`sale`), because the sale happened here.                                                                                                                          |
| Direction         | Tonbab → Khao Pad as `sync` rows. None the other way.                                                                                                                                                                                                  |
| Match keys        | A Tonbab level push becomes one movement with `delta = new − old`, `reason = 'sync'`, `ref_type = 'tonbab'`, `ref_id = source_ref`.                                                                                                                    |
| Conflict rule     | Rows are append-only on both sides. The #368 invariant (`on_hand` = sum of movements) holds because a `sync` row is a delta, not a set.                                                                                                                |
| On pair           | No back-fill of Tonbab history. The first push writes one `sync` row per SKU that differs.                                                                                                                                                             |
| On unpair         | Rows stay. New rows use local reasons.                                                                                                                                                                                                                 |
| Idempotency       | Partial unique index on (`ref_type`, `ref_id`) for `sync` rows. A replay with the same `source_ref` writes nothing.                                                                                                                                    |
| Code today        | None. Today each change writes an audit row only (`logAudit(..., "inventory.adjusted", ...)` in `stock.ts`, the product page and `product-csv.ts`). Ledger and `applyMovement()` are planned in #368. `setOnHand()` must go through `applyMovement()`. |

### 6.4 Locations (stock)

| Field             | Design                                                                                                                                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner when paired | Tonbab (warehouses).                                                                                                                                                                                                                      |
| Direction         | Tonbab → Khao Pad.                                                                                                                                                                                                                        |
| Match keys        | Tonbab warehouse id in `shop_locations.external_id`. First pair: the admin maps each Tonbab warehouse to a Khao Pad location, or creates one. `default` maps to Tonbab's main warehouse.                                                  |
| Conflict rule     | Owner wins. Name and address come from Tonbab. `fulfils_online` and `is_default` stay Khao Pad settings: they are web-store choices.                                                                                                      |
| On pair           | Pairing the stock group is blocked until every active Khao Pad location is mapped or set inactive. No stock is moved.                                                                                                                     |
| On unpair         | Locations stay with their last name and address. They become editable.                                                                                                                                                                    |
| Idempotency       | Upsert on (`external_source`, `external_id`).                                                                                                                                                                                             |
| Code today        | Only the column: `shop_inventory_levels.location_id`, always `'default'` (`src/plugins/shop/schema.ts`). `shop_locations` is planned in #368. The stock PUT writes `DEFAULT_LOCATION` only; a `location` field is needed once more exist. |

### 6.5 Suppliers (purchasing)

| Field             | Design                                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner when paired | Tonbab (contacts of type supplier).                                                                                                                                   |
| Direction         | Tonbab → Khao Pad.                                                                                                                                                    |
| Match keys        | Thai tax ID + branch first. Then Tonbab id. Names are never auto-matched.                                                                                             |
| Conflict rule     | Owner wins. The supplier form is read-only.                                                                                                                           |
| On pair           | Tonbab suppliers are imported. A local supplier with the same tax ID + branch is linked. Other local suppliers stay, flagged "not in Tonbab", and keep their history. |
| On unpair         | Suppliers stay and become editable.                                                                                                                                   |
| Idempotency       | Upsert on (`external_source`, `external_id`).                                                                                                                         |
| Code today        | None. `shop_suppliers` is planned in #368.                                                                                                                            |

### 6.6 Purchase orders and receiving (purchasing)

| Field             | Design                                                                                                                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner when paired | Tonbab.                                                                                                                                                                                                                                |
| Direction         | Tonbab → Khao Pad: open purchase orders (lines, qty ordered, qty received, expected date, location) as read-only records. They feed **Incoming** on the inventory page.                                                                |
| Match keys        | Tonbab purchase-order id and line id.                                                                                                                                                                                                  |
| Conflict rule     | Owner wins. Receiving happens in Tonbab. The stock effect arrives through the stock level push (`sync` rows), never as a second `po_receive` row, so nothing is counted twice. Cost comes from the catalogue group (Tonbab owns cost). |
| On pair           | Blocked while any local purchase order is `ordered` or `partial`. The screen lists them: receive, close or cancel first. Local `draft` orders are kept but cannot be sent.                                                             |
| On unpair         | Mirrored orders stay, marked "from Tonbab", closed for editing. New orders are local.                                                                                                                                                  |
| Idempotency       | Upsert on (`external_source`, `external_id`) with Tonbab's updated time; older updates are ignored.                                                                                                                                    |
| Code today        | None. `shop_purchase_orders` and receive are planned in #368.                                                                                                                                                                          |

### 6.7 Transfers (stock)

| Field             | Design                                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Owner when paired | Tonbab.                                                                                                                       |
| Direction         | Tonbab → Khao Pad. Stock effect via level pushes per location. Optional read-only mirror of transfers for the history drawer. |
| Match keys        | Tonbab transfer id.                                                                                                           |
| Conflict rule     | Owner wins. The local transfer screen is read-only.                                                                           |
| On pair           | Blocked while a local transfer is `in_transit`. Receive or cancel it first.                                                   |
| On unpair         | Mirrored transfers stay as history.                                                                                           |
| Idempotency       | Upsert on (`external_source`, `external_id`).                                                                                 |
| Code today        | None. Planned in #368.                                                                                                        |

### 6.8 Stock counts (stock)

| Field             | Design                                                           |
| ----------------- | ---------------------------------------------------------------- |
| Owner when paired | Tonbab.                                                          |
| Direction         | Tonbab → Khao Pad. Results arrive as level pushes (`sync` rows). |
| Match keys        | SKU and location.                                                |
| Conflict rule     | Owner wins. The local count screen shows "Managed in Tonbab".    |
| On pair           | Blocked while a local count is open. Apply or discard it first.  |
| On unpair         | Counting works locally again. Past counts stay.                  |
| Idempotency       | Same as stock levels.                                            |
| Code today        | None. Planned in #368.                                           |

### 6.9 Web orders (orders)

| Field             | Design                                                                                                                                                                                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner when paired | Khao Pad.                                                                                                                                                                                                                                                                     |
| Direction         | Khao Pad → Tonbab. Khao Pad sends `order.created`, `order.paid`, `order.cancelled`, `order.refunded`, `order.fulfilled`, `order.delivered` (thin `event_v1`). Tonbab fetches the order with `GET /api/v1/admin/orders/{id}` and books its sales document and stock.           |
| Match keys        | Khao Pad order id (and `order_number` for people). Tonbab keeps it on its sales document.                                                                                                                                                                                     |
| Conflict rule     | Khao Pad wins on order state. Tonbab may add a fulfilment (§6.14) and, with a separate `payments:write` key, record a cash-on-delivery collection. It cannot cancel or refund a web order: `processTransition()` refuses `cancelled`/`refunded` without a Tonbab external id. |
| On pair           | Tonbab may back-fill with `GET /api/v1/admin/orders?updated_since=…`. Khao Pad does nothing.                                                                                                                                                                                  |
| On unpair         | Nothing changes locally. The subscription is deleted (`releaseCredentials()`), so events stop.                                                                                                                                                                                |
| Idempotency       | `X-Khaopad-Event-Id` is stable across retries. Tonbab should use the Khao Pad order id as its `client_request_id` when it creates the sales document.                                                                                                                         |
| Code today        | `OrderService` in `src/plugins/shop/order-service.ts`, `TONBAB_EVENTS` in `src/lib/server/connectors/tonbab.ts`, `src/lib/server/admin-api/orders.ts`, `src/routes/api/v1/admin/orders/`.                                                                                     |

Optional later: store Tonbab's sales-document number on the order, so
the order page can link to it. Not needed for sync.

### 6.10 POS sales (orders)

| Field             | Design                                                                                                                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner when paired | Tonbab.                                                                                                                                                                                             |
| Direction         | Tonbab → Khao Pad as mirror orders on channel `tonbab_pos`.                                                                                                                                         |
| Match keys        | (`external_source = 'tonbab'`, `external_id`) with the partial unique index from `0030`. Lines: `ext:<orderId>:<n>` from `0031`. Items resolve by SKU.                                              |
| Conflict rule     | First import wins (create-only). Changes come as transitions. State transitions are last-write-wins (`skipped`, never an error). A refund Khao Pad cannot account for is an error, not a skip.      |
| On pair           | No history import by default. See open decision 7.                                                                                                                                                  |
| On unpair         | Mirror orders stay, with their channel and external id. They become editable like any order. A re-pair with the same Tonbab account recognises them by external id.                                 |
| Idempotency       | Unique index on external identity; deterministic line ids; partial-import repair with compare-and-swap; refunds dedupe on `tonbab:<khaopadOrderId>:<seq>`.                                          |
| Code today        | `src/lib/server/sync/tonbab.ts` (`processTonbabSync`, `processUpsert`, `processTransition`), `src/routes/api/sync/tonbab/+server.ts`, `OrderService.createExternalOrder()`, `getOrderByExternal()`. |

### 6.11 Customers (customers)

| Field             | Design                                                                                                                                                                                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner when paired | Split. Khao Pad creates customers (checkout, accounts) and owns what the customer typed: name, email, addresses, consent. Tonbab enriches: its customer id, company, customer group or tags.                                                                                |
| Direction         | Both ways. Khao Pad → Tonbab: customer data inside the order read (needs `customers:read`, already in `TONBAB_SCOPES`). Tonbab → Khao Pad: enrichment fields only (planned).                                                                                                |
| Match keys        | Normalised email first (the key Khao Pad already uses everywhere). Then normalised phone (`normalizePhone()` in `src/lib/shop/phone.ts`). No match on name.                                                                                                                 |
| Conflict rule     | Field level, like products. A Tonbab push never overwrites a Khao Pad field. Marketing consent is never imported from Tonbab: consent given in Khao Pad stays the only consent Khao Pad acts on (PDPA).                                                                     |
| On pair           | No bulk export of customers. Tonbab learns customers from orders. Tonbab may push enrichment for customers it can match; unmatched Tonbab contacts are not created in Khao Pad.                                                                                             |
| On unpair         | Enrichment rows stay as read-only history on the customer page. Nothing is deleted.                                                                                                                                                                                         |
| Idempotency       | Upsert on (`external_source`, `external_id`) in a link table keyed by normalised email (planned).                                                                                                                                                                           |
| Code today        | No customer table. `src/lib/server/shop/admin-customers.ts` (read model by email), `src/lib/server/account/index.ts` (accounts, matched by verified email), `customer_addresses` in `src/lib/server/content/schema.ts`, PII gating in `src/lib/server/admin-api/orders.ts`. |

### 6.12 Refunds and returns (orders)

| Field             | Design                                                                                                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner when paired | The channel that took the sale. Khao Pad for web orders. Tonbab for POS orders.                                                                                                                                                                            |
| Direction         | Web: Khao Pad → Tonbab through `order.refunded`; Tonbab issues the credit note. POS: Tonbab → Khao Pad through a `refunded` transition with `seq` (exists).                                                                                                |
| Match keys        | Web: the adjustment id in `shop_order_adjustments`. POS: `tonbab:<khaopadOrderId>:<seq>` in `idempotency_key`.                                                                                                                                             |
| Conflict rule     | Each side refunds only the orders it owns. Restock: while Tonbab owns stock, returned goods are received in Tonbab and arrive as `sync` rows. Khao Pad's restock action (`return` / `refund_restock`, planned #368) is hidden so stock is not added twice. |
| On pair           | Nothing to import.                                                                                                                                                                                                                                         |
| On unpair         | Refunds stay in the ledger. Restock works locally again.                                                                                                                                                                                                   |
| Idempotency       | `shop_order_adjustments.idempotency_key` (unique where not null); `findRefundByIdempotencyKey()` runs before the balance check.                                                                                                                            |
| Code today        | `OrderService.recordRefund()`, `requestReturn()`, `transitionReturn()` in `src/plugins/shop/order-service.ts`; `shop_returns` in `src/plugins/shop/schema-operations.ts`. Refunds do not restock today.                                                    |

Tonbab needs the returned lines for a credit note. The order read should
carry return lines (`shop_returns.items_json`). Check and add in the
orders follow-up.

### 6.13 Tax invoice details (orders)

| Field             | Design                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Owner when paired | Khao Pad captures the request (entity name, tax ID, branch). Tonbab issues the tax invoice and owns its number.                                                                                  |
| Direction         | Khao Pad → Tonbab. Optional: Tonbab → Khao Pad with the invoice number and a document link for the order page.                                                                                   |
| Match keys        | Khao Pad order id.                                                                                                                                                                               |
| Conflict rule     | Khao Pad's captured details are final once the order is paid. Corrections go through Tonbab's own credit/re-issue flow.                                                                          |
| On pair           | Tonbab may back-fill recent orders with a request.                                                                                                                                               |
| On unpair         | Captured details stay on the order. Any stored invoice number stays as a reference.                                                                                                              |
| Idempotency       | Per order: at most one request. The return of the invoice number is an upsert on order id.                                                                                                       |
| Code today        | `src/plugins/shop/checkout-extensions.ts`, `src/lib/shop/address-validation.ts`, `tax_invoice_request` in `serializeOrders()` (`src/lib/server/admin-api/orders.ts`, gated on `customers:read`). |

### 6.14 Shipments and tracking (orders)

| Field             | Design                                                                                                                                                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner when paired | Whoever ships the order. A store setting says who ships web orders: Khao Pad or Tonbab.                                                                                                                                                                                                                    |
| Direction         | Tonbab ships → `POST /api/v1/admin/orders/{id}/fulfillments` (exists). Khao Pad ships → `order.fulfilled`, and Tonbab reads carrier and tracking from the order.                                                                                                                                           |
| Match keys        | Order id. Tonbab's shipment id as `external_ref` (today only written to the audit log).                                                                                                                                                                                                                    |
| Conflict rule     | First fulfilment wins. A second one is a no-op: `fulfilOrder()` returns the order as is when it is already fulfilled. Partial fulfilment does not exist yet (`line_ids` must be null).                                                                                                                     |
| On pair           | Nothing to import.                                                                                                                                                                                                                                                                                         |
| On unpair         | Fulfilments stay.                                                                                                                                                                                                                                                                                          |
| Idempotency       | `Idempotency-Key` on the POST; already-fulfilled is idempotent. Store `external_source` and `external_id` on `shop_fulfillments` so the shipment id survives (planned).                                                                                                                                    |
| Code today        | `src/lib/server/admin-api/fulfillments.ts`, `src/routes/api/v1/admin/orders/[id]/fulfillments/+server.ts`, `OrderService.markFulfilled()`, `markDelivered()`, `shop_fulfillments` in `src/plugins/shop/schema-operations.ts`, transitions `fulfilled`/`delivered` for POS orders in `processTransition()`. |

### 6.15 Khao Pad only: discounts, promotions, analytics

- **Discounts and promotions** run in Khao Pad's checkout
  ([discounts](../discounts.md)). The concept map does not sync them.
  Note: Tonbab can already push promotions and personal codes through
  the promotions contract (`discounts:read`, `discounts:write`,
  cross-channel codes). That is an existing, separate contract, not part
  of this map.
- **Analytics and visitor sources** stay in Khao Pad
  ([analytics](../ANALYTICS.md)). Nothing syncs.

## 7. Identity and idempotency

Three layers, used together:

1. **Stored external id + source.** Every synced row keeps
   (`external_source`, `external_id`) with a partial unique index. This
   is the durable dedupe key. It also lets a re-pair find old rows.
2. **Request keys.**
   - Tonbab → Khao Pad writes send `Idempotency-Key` (required by
     `withIdempotency()`, kept 24 hours).
   - Khao Pad → Tonbab writes send a deterministic key, built like
     `idempotencyKey()` in `tonbab-promotions.ts`, as both the
     `Idempotency-Key` header and `client_request_id`. Tonbab's replay
     window is limited, so layer 1 stays the real guarantee.
3. **Ordering guards.** `revision` for product snapshots, `observed_at`
   for stock levels, source `updated_at` for mirrored records. Older
   data never overwrites newer data.

No echo: events Tonbab caused carry `origin_connector` and are not sent
back to Tonbab's subscription (`src/lib/server/webhooks/event-v1.ts`).
Every new Tonbab write path must set it.

## 8. Webhooks out, cron reconcile

Push is fast but can lose data. The webhook dispatcher says so itself:
events fire after the write commits, and there is no transactional
outbox yet (`src/lib/server/webhooks/index.ts`). So every group gets
two paths:

1. **Push.** Khao Pad → Tonbab through the connector's `event_v1`
   subscription, retried by `/api/webhooks/cron/retry` (1 min, 5 min,
   30 min, 2 h, 12 h, then `dead`). Tonbab → Khao Pad through signed
   pushes to the endpoints in §3.
2. **Reconcile on a schedule.** The pattern is the Beam reconcile: ask
   the other side, trust only what you fetched, and settle through the
   same code path as the push so racing it is harmless
   (`reconcilePendingBeamOrders()`, `decideReconcile()`, run from
   `/api/shop/cron/sweep`). `sweepCentralCommits()` is the same idea for
   cross-channel codes.

Per group:

| Group      | Who reconciles                      | How                                                                                               |
| ---------- | ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| catalogue  | Tonbab                              | Outbox sweep by revision, daily full push (product-sync contract, "Catching up after an outage"). |
| stock      | Tonbab, plus a Khao Pad drift check | Tonbab re-pushes levels. Khao Pad's job compares and reports; it never sets stock itself.         |
| purchasing | Tonbab                              | Re-push open purchase orders changed since the last ack.                                          |
| customers  | Tonbab                              | Re-push enrichment changed since the last ack.                                                    |
| orders     | Tonbab pulls                        | `GET /api/v1/admin/orders?updated_since=…` with overlap; dedupe by order id.                      |

A Khao Pad-side reconcile job runs as a connector sync job
(`enqueueJob()` with a `dedupeKey`), so it gets retries, leases and the
Activity screen for free. It needs a read API on Tonbab's side. See
open decision 4.

## 9. Pair and unpair sequences

### 9.1 Pair a group

1. Super admin pairs Tonbab (exists: **Connect**, pairing code,
   `activate`). No group is owned yet except what the capability
   defaults say (see open decision 2).
2. Admin opens the group's card on the Tonbab page and clicks
   **Start sync** for that group.
3. **Pre-flight.** Khao Pad checks blockers and lists them:
   - stock: open counts, transfers in transit, unmapped locations;
   - purchasing: stock not owned by Tonbab, orders `ordered`/`partial`;
   - catalogue: SKU duplicates that would give `SKU_CONFLICT`.
4. **Dry-run import.** Tonbab sends its data with `dry_run: true`, or
   Khao Pad stages it, as the product Import screen does today
   (`listStagedProducts()`). Khao Pad shows three lists:
   - **matched** (by the keys in §6): will be linked;
   - **only in Tonbab**: will be created (drafts for products, mirrors
     for the rest);
   - **only in Khao Pad**: stay, flagged "not in Tonbab", never deleted.
5. Admin confirms. Khao Pad turns the capability on (audited as
   `connector.update` by `setCapabilities()`) and applies the import. Changes to stock
   write `sync` movements.
6. UIs for that group switch to read-only with the badge.

### 9.2 Unpair a group, or disconnect

Turning a capability off, or **Disconnect**, does the same for the
group's data:

1. `conceptOwner()` returns null at once. Forms come back.
2. Synced rows stay with `external_source` and `external_id`. They are
   now plain local rows that remember where they came from.
3. Ledger rows, order events and `sync_log` stay.
4. Disconnect also revokes the key, deletes the subscription and wipes
   the inbound secret (`releaseCredentials()` in `tonbab.ts`) and cancels
   queued jobs (`disconnectConnector()` in `service.ts`).
5. Pausing (`setPaused()`, or Tonbab's `deactivate`) does **not** hand
   ownership back. Pause stops traffic. Only off or disconnect changes
   the owner.

### 9.3 Re-pair

Link rows are keyed by connector id (`connector_products`,
`connector_variant_links`, `connector_media`). A new pairing makes a new
connector id. Two problems follow:

- `connector_variant_links` has a unique index on `variant_id` across
  all connectors. Old links survive a disconnect. The first SKU match
  after a re-pair will likely fail on that index. No test covers
  re-pairing.
- `productSyncInfo()` and `applyToLinked()` count every
  `connector_products` row for a product, old installs included, so
  title sync is skipped as "needs single source".

Proposal: when `activate` reports the same `tonbab.tenant_id` as the
last disconnected install, move its link rows to the new connector id
in one batch. When the tenant differs, mark the old links released so
SKU matching can start clean, and keep the old rows as history. See
open decision 6.

## 10. Failure handling

| Failure                                  | Behaviour                                                                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tonbab unreachable (Khao Pad → Tonbab)   | Jobs retry on the backoff schedule, then `dead`. Visible under Activity with Retry and Dismiss. Checkout never waits on Tonbab, except cross-channel codes, which fail closed. |
| Khao Pad unreachable (Tonbab → Khao Pad) | Tonbab retries from its outbox. Pushes are idempotent, so replays are safe.                                                                                                    |
| One bad item in a batch                  | Per-item error in the response. The rest apply. Same as product and POS pushes today.                                                                                          |
| Unknown SKU                              | Per-item error `sku_not_found`. Listed on the reconcile report.                                                                                                                |
| Stale data                               | Ignored by the ordering guard (`stale_revision`, `stale_observed_at`).                                                                                                         |
| Money mismatch                           | Error, never a skip (refund beyond balance). Surfaces to an operator.                                                                                                          |
| Signature or key rejected                | 401. Nothing is applied. The sender sees the error and must re-pair or fix its clock.                                                                                          |
| Connector in `error`                     | Ownership stays with Tonbab (open decision 1). The badge adds "Sync has a problem" with a link to Activity.                                                                    |
| Drift found by reconcile                 | Reported, not auto-fixed, for stock. Auto-fixed for mirrored records (purchase orders, transfers, suppliers) by applying Tonbab's newer version.                               |

Every inbound item is written to `sync_log`. Every ownership change is
audited.

## 11. Rollout

Each sync lands only after its stand-alone feature is in Khao Pad.

| Phase | Lands after                   | Sync work                                                                                                                                                     |
| ----- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | now                           | `conceptOwner()` with `stockOwner()` as alias. One owning-status rule. Re-pair fix (§9.3). Fix the capability gaps in §13. No schema change beyond link rows. |
| 1     | #368 PR 1 (ledger)            | `setOnHand()` through `applyMovement()` as `sync` rows. Unique `ref_id` for sync rows. POS deduction rule (open decision 3).                                  |
| 2     | #368 PR 2 (inventory page)    | Read-only inventory page and history drawer while Tonbab owns stock. Khao Pad drift report.                                                                   |
| 3     | #368 PR 3 (locations)         | Warehouse mapping, `location` on the stock PUT, pre-flight for unmapped locations.                                                                            |
| 4     | #368 PR 4 (suppliers, POs)    | `purchasing.sync`: suppliers and purchase-order mirrors, Incoming from Tonbab.                                                                                |
| 5     | #368 PR 5 (transfers, counts) | Read-only transfers and counts, pre-flight blockers.                                                                                                          |
| 6     | customers list (exists)       | `customers.sync`: enrichment link table, match by email then phone.                                                                                           |
| 7     | orders (exist)                | Return lines in the order read, `order.tax_invoice_requested`, fulfilment external id, "who ships" setting, optional invoice number back.                     |

### Suggested follow-up issues

One per group:

1. **Catalogue: re-pair and owner helper.** `conceptOwner()`, owning
   status rule, re-pair adoption of link rows, test for re-pair.
2. **Stock: ledger-backed sync.** `sync` movements, drift report,
   read-only inventory page, locations mapping, transfers and counts
   read-only, POS deduction rule.
3. **Purchasing: suppliers and purchase orders from Tonbab.**
   `purchasing.sync`, mirrors, Incoming, pre-flight.
4. **Customers: enrichment from Tonbab.** Link table, match rules,
   consent stays local.
5. **Orders: finish the outbound half.** Enforce `orders.import` and
   `orders.export`, emit `order.tax_invoice_requested`, return lines,
   fulfilment external id, "who ships" setting.

## 12. Tests each phase needs

- Ownership: every write path for the group refuses non-owner writes
  with 409, and allows the connector's key. Run against the real
  migrations, like `src/lib/server/connectors/tonbab.integration.node.test.ts`.
- Unpair: after capability off and after disconnect, every form is
  editable and no row is lost. Like
  `src/lib/server/connectors/product-sync/editor-guard.integration.node.test.ts`
  ("unlocks every field once Tonbab is disconnected").
- Replays: the same push twice writes once.
- Ledger invariant with `sync` rows: `on_hand` equals the sum of
  movements.
- Admin screens pass at 1440 px and 390 px, in Thai and English, with
  the badge shown.

## 13. Where the code differs from the issue table

- **Only two capabilities gate anything.** `inventory.sync`
  (`stockOwner()`) and `products.sync` (`productSyncEnabled()`) change
  behaviour. `orders.import`, `orders.export` and `accounting.post` are
  labels only (`src/routes/(admin)/admin/settings/apps/labels.ts`).
  `/api/sync/tonbab` accepts POS pushes whenever the inbound secret is
  set, and order events go to Tonbab's subscription whatever the
  capabilities say.
- **`order.tax_invoice_requested` is never sent.** It is listed in
  `TONBAB_EVENTS`, but it is not registered in
  `src/plugins/shop/index.ts` and nothing emits it. The tax invoice
  request only reaches Tonbab inside the order read.
- **"POS sales exist (v3.14)".** The POS push exists, but the code and
  docs tie it to v4.0 / #160 Phase E-1 (`0030`, `0031`). The version in
  the issue looks off.
- **Stock owner is per SKU, not per store.** Variants without a SKU stay
  Khao Pad's even while Tonbab owns stock.
- **POS pushes deduct local stock even when Tonbab owns stock**
  (`processUpsert()`), which can double-count against Tonbab's own level
  pushes (§6.2).
- **Customers have no table.** The customer list is a read model keyed
  by email. Phone is only on saved addresses and order addresses. "Both
  ways, matched on email/phone" needs a new link table.
- **Fulfilment `external_ref` is not stored on the fulfilment.** It only
  goes to the audit log.
- **Refunds do not restock.** `refund_restock` is new in #368. Only
  cancelling a paid POS order restores stock today
  (`restoreVariantOnHand()` in `markCancelled()`).
- **Re-pairing is not handled** for product links (§9.3).
- **Owning statuses differ.** `stockOwner()` owns in `active` and
  `paused`; `productSyncEnabled()` also in `error`.
- **`client_request_id` is not used in Khao Pad yet.** Khao Pad's own
  API uses `Idempotency-Key`. The one Khao Pad → Tonbab call path today
  (promotions) sends `Idempotency-Key`.

## 14. Open decisions for the owner

1. **Which connector states keep ownership with Tonbab?**
   - a. `active` and `paused` only (today's `stockOwner()`).
   - b. `active`, `paused` and `error` (today's `productSyncEnabled()`).
   - c. Any state except `disconnected`.
   - Recommendation: **b**. A broken link should not quietly hand
     ownership back and let two systems edit the same stock. Only
     switching off or disconnecting changes the owner.

2. **Which groups start owned by Tonbab right after pairing?**
   - a. Keep today: stock on (`inventory.sync` is in the default
     capabilities), catalogue off.
   - b. Nothing on. Every group goes through its own pre-flight and
     **Start sync**.
   - Recommendation: **b** for new pairings. Existing pairings keep what
     they have. It makes every ownership change a visible, audited step.

3. **POS sales and web sales while Tonbab owns stock.**
   - a. Keep deducting locally and let Tonbab's next level push correct
     it.
   - b. Skip the local deduction for POS pushes while Tonbab owns stock;
     rely on Tonbab's level push only.
   - c. Deduct locally only when the stored `observed_at` is older than
     the sale time.
   - Recommendation: **b** for POS (Tonbab already has the sale), plus a
     rule in the contract that Tonbab's pushed `on_hand` already counts
     every web order it has received. Keep local `reserved` as is.

4. **Who runs the reconcile?**
   - a. Tonbab only (outbox sweeps, as product sync does today).
   - b. Tonbab, plus a Khao Pad drift check that reads Tonbab's levels
     and reports.
   - Recommendation: **b**, report-only on the Khao Pad side. It needs a
     documented read endpoint on Tonbab's side, stored like the
     promotions API base URL and token.

5. **Movement detail from Tonbab.**
   - a. Levels only. Each change is one `sync` row with Tonbab's reason
     in the note.
   - b. A movement feed with Tonbab's reasons mapped to Khao Pad
     reasons (`po_receive`, `transfer_in`, `count`, …).
   - Recommendation: **a** first. It keeps one path and the invariant
     simple. Revisit **b** when merchants ask for richer history.

6. **Re-pair.**
   - a. Same Tonbab tenant: adopt the old links. Other tenant: release
     old links and start clean.
   - b. Always start clean.
   - Recommendation: **a**. A merchant who re-pairs after a key problem
     should not have to relink every product.

7. **POS history on first pair.**
   - a. None. Only sales after pairing.
   - b. A date-bounded import chosen by the admin.
   - Recommendation: **a** by default, **b** as an explicit action.
     Old POS sales would change reports and stock without a clear
     benefit.

8. **Who ships web orders when paired?**
   - a. Always Khao Pad.
   - b. A store setting: Khao Pad or Tonbab.
   - Recommendation: **b**, default Khao Pad. Tonbab can already post
     fulfilments; the setting only decides which screen shows the ship
     button.

9. **Customer enrichment shown in Khao Pad.**
   - a. Tonbab id and a link only.
   - b. Also company and customer group or tags.
   - Recommendation: **a** first. It keeps personal data in one place.
     Add **b** when there is a use for it in Khao Pad (segments).

10. **Tax invoice number back from Tonbab.**
    - a. Not stored.
    - b. Store the number and a document link on the order.
    - Recommendation: **b**. Customers ask for it, and support needs to
      find it from the order page.
