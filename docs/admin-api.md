# Admin API v1

A JSON API for back-office integrations (POS, accounting, warehouse, AI
assistants): read orders, products and stock; mark orders fulfilled; record
cash-on-delivery collections; set stock counts. Base path: `/api/v1/admin`. Version: `2026-12-25`.

The public content API (`/api/v1/articles`, …) is separate and unchanged.

## Keys and scopes

Create a key under **Admin → API keys** (super-admin). Pick only the
scopes the integration needs. Send it as:

```
Authorization: Bearer kp_live_…
```

| Scope                | Grants                                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `orders:read`        | `GET /orders`, `GET /orders/{id}`                                                                                             |
| `customers:read`     | Adds customer data to order responses. Without it, `email`, `customer`, addresses and `tax_invoice_request` are `null`.       |
| `fulfillments:write` | `POST /orders/{id}/fulfillments`                                                                                              |
| `payments:write`     | `POST /orders/{id}/payments` (marks an order paid). Never part of a default or connector grant: create a key for it.          |
| `products:read`      | `GET /products`, `GET /products/{id}`, `GET /collections`                                                                     |
| `inventory:read`     | `GET /inventory`, `GET /inventory/{sku}/movements`, `GET /locations`                                                          |
| `inventory:write`    | `PUT /inventory/{sku}`, `PUT /inventory`, `POST /inventory/{sku}/adjust`, `POST /locations`, `PUT` / `DELETE /locations/{id}` |
| `orders:write`       | Reserved.                                                                                                                     |
| `products:write`     | Reserved for product editing (used by the MCP server).                                                                        |
| `discounts:read`     | `GET /discounts`, `GET /discounts/{id}`, `…/usage`, `GET /discounts/by-external/{external_id}`, `GET /discount-redemptions`   |
| `discounts:write`    | `PUT /discounts/by-external/{external_id}`, `…/codes`, `…/codes/disable`, `…/status`                                          |

Each scope grants exactly itself: `inventory:write` does not imply
`inventory:read`. The content wildcard `*:read` covers only the content
read scopes. It never grants an admin scope or a write scope
(`articles:write`, `pages:write`, `products:write`), so existing content
keys gain no new access. Scope names are stable: new ones are added,
existing ones are never renamed.

## Requests and responses

- JSON in and out. Every response has a `Request-Id` header.
- Errors: `{ "error": { "code", "message", "request_id", "details" } }`.

| Status | Codes                                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------ |
| 400    | `invalid_request` (`details.param`, `details.field`, or `details.header` for a missing Idempotency-Key)                  |
| 401    | `missing_key`, `invalid_key`, `key_revoked`, `key_expired`                                                               |
| 403    | `insufficient_scope` (`details.required`)                                                                                |
| 404    | `not_found`, `sku_not_found`                                                                                             |
| 409    | `not_tracked`, `below_zero`, `conflict` (e.g. fulfilling an unpaid order, or the same Idempotency-Key still in progress) |
|        | For `POST /orders/{id}/payments`, `details.reason` says which (see that endpoint).                                       |
| 413    | `too_large` (body over 256 KB or more than 100 bulk items)                                                               |
| 422    | `idempotency_key_reused`                                                                                                 |
| 429    | `rate_limited`                                                                                                           |

### Rate limit

120 requests per minute per key. Every response carries
`RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds).
A 429 adds `Retry-After`.

### Idempotency

`POST` and `PUT` require an `Idempotency-Key` header (any string up to
255 characters; a UUID is ideal). Retrying with the same key and the same
body within 24 hours returns the stored response with
`Idempotent-Replayed: true` and does nothing else. The same key with a
different body is refused with 422. Server errors (5xx) are not stored,
so a retry runs again.

### Pagination

List endpoints return `{ "data": [...], "has_more": bool, "next_cursor": string | null }`.

- `limit`: 1–100, default 50.
- Without `updated_since`: newest first, for browsing.
- With `updated_since=<ISO-8601>`: rows with `updated_at >= updated_since`,
  oldest first, ties broken by id. Use this to sync: store the
  `updated_at` of the last row you processed, re-query from it, and skip
  ids you already have.
- Pass `next_cursor` back as `cursor` with the same other parameters.

## Endpoints

### `GET /orders`

Filters: `updated_since`, `financial_status` (comma list of `pending`,
`paid`, `partially_refunded`, `refunded`, `cancelled`), `channel` (comma
list; prefix with `-` to exclude, e.g. `channel=-tonbab_pos`).

### `GET /orders/{id}`

`{id}` is the order id or its order number (`KHP-…`). Money is integer
satang, copied from the order as it was charged. Refund amounts are
positive. `tax_invoice_request` is present when the buyer gave a tax ID at
checkout.

Payment fields (additive, `api_version` unchanged):

- `payment` — `{ provider, charge_id, method, paid_at }`, or `null` when no
  provider was ever attached. `provider` is `beam`, `stripe`,
  `promptpay_direct` (the shop's own PromptPay QR, still awaiting staff
  confirmation), `manual` (staff recorded the payment; `charge_id` is
  `manual:<payments[].id>`), `cod` (cash on delivery: pending until the
  collection is recorded, then `charge_id` is `manual:<payments[].id>`) or
  `external`. `method` is how the order was paid
  (`promptpay`, `card`, `truemoney`, `linepay`, `shopeepay`,
  `mobile_banking`, `bank_transfer`, `cash`, `cod`, `other`), or `null` when the
  gateway did not say (a hosted page where the buyer picked the method).
- `payments[]` — the money that arrived, one entry per captured payment
  (succeeded and unapplied rows of the payment ledger; pending, failed and
  superseded attempts are left out):

  ```json
  {
    "id": "ptx_…",
    "kind": "charge",
    "provider": "beam",
    "method": "promptpay",
    "status": "succeeded",
    "amount_satang": 202100,
    "currency": "THB",
    "fee_satang": null,
    "provider_charge_id": "chg_…",
    "reference": "KHP-2026-00042",
    "settlement_ref": null,
    "captured_at": "2026-12-25T04:12:09Z",
    "created_at": "2026-12-25T04:10:00Z",
    "resolved_at": null
  }
  ```

  `kind` is `charge` (a gateway payment), `manual` (recorded by staff) or
  `external` (paid in another system, for example a POS sale pushed in).
  `status` is `succeeded` (applied to the order) or `unapplied`: money
  that arrived but did not pay the order — paid after it was cancelled,
  the wrong amount, or a second payment on an already-paid order. An
  unapplied payment never changes `financial_status`; it is a refund-due
  liability until `resolved_at` is set (staff refunded or settled it, or
  a gateway refund of that exact charge arrived).
  `fee_satang` is `null` when the fee is unknown; Khao Pad never computes
  gateway fees. Orders paid before the ledger existed have one entry
  built from the order itself.

- Adding a payment row (or resolving one) bumps `updated_at`.
- `amounts.unapplied_satang` — the sum of unapplied payments not yet
  resolved. Greater than 0 means the store owes the buyer a refund (see
  fixture `orders.get.refund-due.json`).
- `amounts.paid_satang` — the sum of succeeded `payments[].amount_satang`. It equals
  `total_satang` for an order paid once. `net_paid_satang` keeps its
  meaning (`total_satang − refunded_satang` once paid).
- `amounts.cod_fee_satang` — the part of `shipping_satang` that is the
  cash-on-delivery fee; `0` for every other order. Informational: the total
  is still `subtotal − discount + shipping + tax`.
- `discounts[]` — every discount the order applied, in application order
  (product, order, shipping): `{ id, discount_id, external_id, code,
code_external_ref, title, type, class, value, amount_satang,
campaign_id }`. `code` is `null` for an automatic discount. Each line
  has `discount_allocations[]` (`{ order_discount_id, amount_satang }`,
  summing to its `discount_allocated_satang`) and `is_gift` (a gift line
  keeps its list price and is allocated in full).
  `amounts.shipping_discount_satang` (also `shipping.discount_satang`) is
  the part of `discount_satang` paid against shipping. `discount` still
  describes the primary discount (the first typed code, else the
  largest). Orders from before the promotions engine report their single
  discount as one entry. Shapes and invariants:
  [`contracts/connectors/promotions.md`](../contracts/connectors/promotions.md) §5.

`attribution` (added without an api_version change; treat it as optional)
is the web order's marketing source, or `null`. It is `null` when the
shopper didn't accept analytics cookies, and on POS, marketplace and older
orders:

```json
"attribution": {
  "first_touch": {
    "channel": "paid_social", "source": "facebook", "medium": "paid_social",
    "campaign": "xmas-2026", "content": "carousel-a", "term": "none",
    "referrer_host": "facebook.com", "landing_path": "/th/collections/gift-sets",
    "click_id_type": "fbclid", "click_id": "IwAR3xYz", "at": "2026-12-20"
  },
  "last_touch": { "…": "same shape" },
  "discount_code": "XMAS10",
  "referring_article_id": null
}
```

`channel` is one of `direct`, `organic_search`, `paid_search`, `social`,
`paid_social`, `email`, `affiliate` or `referral`. Untagged values are the
literal `none`, and values that failed normalisation are `other`.
`click_id` is `null` without `customers:read`, and also when the shopper
didn't grant marketing consent. `at` is a UTC date. Webhook bodies don't
change: they still point at the order, and receivers read `attribution`
from `GET /orders/{id}`. The field is informational. Report by the order's
own `channel` for POS and marketplace sales.

### `POST /orders/{id}/fulfillments`

```json
{
  "carrier": "kerry",
  "tracking_number": "KEX123",
  "line_ids": null,
  "notify_customer": true,
  "external_ref": "wms:SHP-91"
}
```

Marks a paid order fulfilled (all lines: `line_ids` must be `null`),
records the carrier and tracking number, emits `order.fulfilled` and, if
`notify_customer` is not `false`, sends the shipped email. Returns 201
with the order. If the order is already fulfilled, returns 200 with the
order and changes nothing. An unpaid order is 409, except a cash-on-delivery
order (`payment.provider` `cod`), which ships before it is paid.

### `POST /orders/{id}/payments`

Records money collected outside Khao Pad. Today only cash on delivery:
the courier collected, your back office reconciled the remittance, and
tells Khao Pad which order it pays. Scope `payments:write`.

```json
{
  "source_ref": "tonbab:REM-2026-0042:KHP-2026-00052",
  "method": "cod",
  "amount_satang": 208100,
  "currency": "THB",
  "collected_at": "2026-12-26T09:30:00Z",
  "note": "Kerry COD remittance 2026-12-26"
}
```

- `source_ref` (required): your id for this collection, 1–128 printable
  ASCII characters, not starting with `slip:`. **The same order and
  `source_ref` is one payment forever**: a retry with another
  Idempotency-Key, even days later, returns 200 with the order and records
  nothing. The ledger row's `reference` is this value.
- `amount_satang` must equal `amounts.total_satang`. `collected_at` and
  `note` are optional and kept in the ledger note.
- 201 with the order (now `financial_status: paid`, `payment.provider:
cod`, `payment.method: cod`, one `payments[]` entry with `kind: manual`,
  `provider: cod`, `method: cod`). Goes through the same path as the staff
  **Record payment** button: receipt email, stock committed, `order.paid`
  webhook. The legacy status follows fulfilment (an already delivered
  order stays `delivered`).
- 409 `conflict`, `details.reason`:
  `not_cod` (the order was not placed as cash on delivery),
  `not_pending` (no longer awaiting payment: paid, cancelled, refunded),
  `amount_mismatch` (with `details.total_satang`),
  `source_ref_reused` (that `source_ref` was recorded with another amount).
- 400 `invalid_request` lists every problem in `details.errors`.

Fixtures: `payments.post.request.json`, `payments.post.response.json`.
Validators: `src/lib/server/connectors/payments-contract.ts`.

### `GET /products`, `GET /products/{id}`

Filters: `updated_since`, `status` (`draft`, `active`, `archived`), `sku`.
`{id}` is the product id or handle. Variants are embedded with their
stock at the default location.

`images` lists the product gallery in display order. The first entry is
the featured image. Each entry has `media_id`, `position` (0-based),
`alt` (the product-specific alt text, or `null` to use the media
library's) and `url`, a path on the site's origin
(`/api/media/{media_id}`). A product with no gallery lists its featured
image alone; a product with no images has `[]`. Added in 0057; clients
that ignore unknown fields are unaffected.

`source` is `null` unless the product is fed by a connector's product
sync (0062). For Tonbab it is
`{ kind: "tonbab", tonbab_product_ids, synced_at, hidden_by_source,
price_owner, sync_title_description }`, and each variant carries
`tonbab_variant_id` (or `null`). See
`contracts/connectors/product-sync.md`.

### `GET /inventory`

Stock per SKU at the default location (the one checkout reserves from;
see `GET /locations`). Filters: `updated_since`, `sku`
(comma list, at most 100).

Each item also carries `reorder_point` and `reorder_qty` (5.3; `null`
when not set, so the store's low-stock line of 5 applies).

### `PUT /inventory/{sku}/reorder`

```json
{ "reorder_point": 6, "reorder_qty": 24 }
```

Sets the variant's reorder point (low stock when available, summed over
every location, is at or below it) and reorder qty (what "Create PO for
these" suggests). Send either or both; `null` clears a value. Whole
numbers from 0 to 1,000,000, otherwise 400 `invalid_request`. Returns
`{ sku, variant_id, reorder_point, reorder_qty, changed }`. Unknown SKU:
404 `sku_not_found`; stock not tracked: 409 `not_tracked`; while Tonbab
owns stock: 409 `conflict`. Audited as `inventory.reorder_updated` with
before and after. Needs `inventory:write`.

### `PUT /inventory/{sku}`

```json
{
  "on_hand": 40,
  "observed_at": "2026-12-25T06:00:00Z",
  "source_ref": "wms:mv_8812"
}
```

Sets the **absolute** on-hand count (not a delta) at the default location. `reserved` is left
alone, so `available = on_hand − reserved`. When `observed_at` is sent,
the newest observation wins: a request older than the last applied one
returns 200 with `"applied": false, "reason": "stale_observed_at"`, so a
delayed retry can't roll stock back. Unknown SKU: 404 `sku_not_found`.
Stock not tracked for that variant: 409 `not_tracked`.

A change writes an audit-log entry and emits `inventory.adjusted`, with
`origin.api_key_id` set to the calling key so an integration can skip its
own echo. An increase triggers back-in-stock emails.

### `PUT /inventory`

```json
{
  "items": [
    { "sku": "A", "on_hand": 4 },
    { "sku": "B", "on_hand": 0, "observed_at": "…" }
  ]
}
```

Up to 100 items, applied in order. Returns
`{ "results": [{ "sku", "applied", "reason?", "error?": { "code", "message" } }] }`.
One bad item never fails the rest.

### `POST /inventory/{sku}/adjust`

```json
{ "delta": -2, "reason": "adjust_damaged", "note": "Dropped in the store" }
```

A manual change with a reason, as on the Products › Inventory page.
Send exactly one of `delta` (a non-zero integer) or `set` (the new
on-hand count, 0 or more). `reason` is one of `adjust_received`,
`adjust_correction`, `adjust_damaged`, `adjust_theft`, `adjust_lost`,
`count`. Optional `location`: the id of an active location (default:
the default location). Stock can start at a location this way; an
unknown or switched-off location returns 400 `invalid_request`. A change that would
take stock below 0 returns 409 `below_zero`. While Tonbab owns stock,
SKU'd variants return 409 `conflict`. Writes a ledger row, an audit
entry and `inventory.adjusted`; an increase triggers back-in-stock
emails. Needs an `Idempotency-Key` like every POST.

### `GET /inventory/{sku}/movements`

The stock ledger for one SKU, newest first: `id`, `delta`, `balance`
(on hand after the row), `reason`, `ref_type`, `ref_id`, `note`,
`created_at`. Query: `location` (default: the default location), `limit` (1–100,
default 50). Every change to on-hand is a row, so for each SKU and
location on hand equals the sum of its deltas.

### `GET /locations`

Every stock location, default first: `id`, `name`, `address` (`line1`,
`line2`, `district`, `province`, `postcode`, `country`, `phone`, all
optional), `is_default`, `fulfils_online`, `active`, `on_hand` (units
across tracked variants), `stocked_items`, `created_at`, `updated_at`.

### `POST /locations`, `PUT /locations/{id}`, `DELETE /locations/{id}`

```json
{
  "name": "Bang Na warehouse",
  "address": { "province": "Bangkok" },
  "fulfils_online": true
}
```

`POST` creates (201) and `PUT` updates; fields left out of a `PUT` keep
their value. Exactly one location is the default, and checkout reserves
stock there: send `"is_default": true` to move the default (the old one
stays as it was otherwise). The default must stay `active` and
`fulfils_online`, and cannot be unset directly (409 `conflict`). Names
are unique (409 `conflict`). `DELETE` works only for a location that
never held stock; otherwise send `"active": false`. While Tonbab owns
stock, every write returns 409 `conflict`. Each write is audited
(`location.created`, `location.updated`, `location.deleted`).

### `GET /suppliers`, `POST /suppliers`, `PUT /suppliers/{id}`, `DELETE /suppliers/{id}`

```json
{
  "name": "Siam Glass Co.",
  "tax_id": "0105536092641",
  "branch": "00000",
  "contact_name": "Khun Somchai",
  "phone": "02 123 4567",
  "address": { "line1": "99 Rama 9 Rd", "province": "Bangkok" },
  "payment_terms": "30 days"
}
```

Who you buy stock from. `GET` (`inventory:read`) lists them, active
first: `id`, `name`, `tax_id`, `branch`, `contact_name`, `email`,
`phone`, `address`, `payment_terms`, `notes`, `active`, `created_at`,
`updated_at`. Writes need `inventory:write`. `tax_id` is a Thai tax ID
(13 digits with a valid check digit; spaces and dashes are ignored) and
`branch` is 5 digits (`00000` = head office, the default when a tax ID is
given). Names are unique (409 `conflict`). Fields left out of a `PUT`
keep their value. `DELETE` works only for a supplier no purchase order
names; otherwise send `"active": false`. Audited as `supplier.created`,
`supplier.updated`, `supplier.deleted`.

### `GET /purchase-orders`, `GET /purchase-orders/{id}`

Newest first. Query: `status` (`open` = draft, ordered or partial; or one
of `draft`, `ordered`, `partial`, `received`, `closed`, `cancelled`),
`supplier` (id), `q` (number, reference, supplier, SKU or title), `limit`
(1–200, default 50). Each order: `id`, `number` (`PO-0001`), `status`,
`supplier_id`, `supplier_name`, `location`, `expected_at`, `currency`,
`reference`, `notes`, `units_ordered`, `units_received`, `total_satang`
(qty × unit cost over lines with a cost) and the status timestamps. One
order adds `lines` (`id`, `variant_id`, `sku`, `title`, `qty_ordered`,
`qty_received`, `unit_cost_satang`) and `receipts` (`seq`, `units`,
`note`, `created_at`). Lines keep the title and SKU they were ordered
with.

### `POST /purchase-orders`, `PUT /purchase-orders/{id}`, `DELETE /purchase-orders/{id}`

```json
{
  "supplier_id": "sup_…",
  "location": "default",
  "expected_at": "2027-01-20",
  "reference": "QT-2026-118",
  "lines": [{ "sku": "TEE-M", "qty": 24, "unit_cost_satang": 12000 }]
}
```

`POST` creates a **draft** (201). A line names a variant by `variant_id`
or `sku`; the variant must track stock. `unit_cost_satang` is optional
(leave it out when the cost is not known; then receiving leaves the
variant cost alone). `location` defaults to the default location and
must be active. A draft can change everything with `PUT`; an ordered or
partly received order changes only `expected_at`, `reference` and
`notes`. `DELETE` works only for a draft. Audited as
`purchase_order.created`, `purchase_order.updated`,
`purchase_order.deleted`.

### `POST /purchase-orders/{id}/status`

`{ "to": "ordered" | "closed" | "cancelled" }`. `ordered` needs at least
one line and a supplier; from then on the remaining units count as
**Incoming** on the Inventory page. `closed` stops waiting for the rest
(from ordered, partial or received). `cancelled` works from draft or
ordered, before anything is received. A move the status does not allow
returns 409 `conflict`. Audited as `purchase_order.<to>`.

### `POST /purchase-orders/{id}/receive`

```json
{ "lines": [{ "sku": "TEE-M", "qty": 10 }], "note": "First box" }
```

or `{ "all": true }` for everything still to come. Lines are matched by
`line_id`, `variant_id` or `sku`. Stock goes up at the order's location
as `po_receive` ledger rows. Every line, the receipt, the variant cost
and the new status (`partial` or `received`) are written in one batch:
all of it lands or none does. Receiving more than is still to come
returns 409 `conflict`, and so does a second identical receive sent at
the same time. The variant cost follows the store's cost method
(moving average over stock on hand, or last cost); orders in another
currency than THB leave it alone. Each line sends `inventory.adjusted`
(reason `po_receive`) and an increase triggers back-in-stock emails.
Audited as `purchase_order.received`. While Tonbab owns stock, every
purchasing write returns 409 `conflict`.

### `GET /transfers`, `GET /transfers/{id}`

Newest first. Query: `status` (`open` = draft or in transit; or one of
`draft`, `in_transit`, `received`, `cancelled`), `location` (id, either
end), `q` (number, reference, SKU or title), `limit` (1–200, default
50). Each transfer: `id`, `number` (`TR-0001`), `status`, `from`,
`from_name`, `to`, `to_name`, `reference`, `notes`, `units`,
`line_count` and the status timestamps. One transfer adds `lines` (`id`,
`variant_id`, `sku`, `title`, `qty`, `qty_shipped`, `qty_received`,
`available_at_source`) and `events` (`kind`: `shipped`, `received`,
`cancelled`; `units`, `note`, `created_at`).

### `POST /transfers`, `PUT /transfers/{id}`, `DELETE /transfers/{id}`

```json
{
  "from": "default",
  "to": "loc_…",
  "reference": "Van 2",
  "lines": [{ "sku": "TEE-M", "qty": 12 }]
}
```

`POST` creates a **draft** (201). Both locations must be active and
different. A line names a variant by `variant_id` or `sku`; the variant
must track stock. A draft changes everything with `PUT` (fields left out
keep their value); a transfer in transit changes only `reference` and
`notes`. `DELETE` works only for a draft. Audited as `transfer.created`,
`transfer.updated`, `transfer.deleted`.

### `POST /transfers/{id}/status`

`{ "to": "in_transit" | "received" | "cancelled", "note": "…" }`.

- `in_transit` (ship): every line leaves the source as a `transfer_out`
  ledger row. Each line needs that much **available** stock (on hand
  minus committed) at the source, or the call returns 409 `below_zero`
  with `details.lines` (SKUs) and nothing moves. While in transit the
  units count as **Incoming** at the destination.
- `received`: every line arrives at the destination as `transfer_in`.
- `cancelled`: a draft just closes. In transit, the stock goes back to
  the source (`transfer_in` there).

Each step is one batch (the step row, every ledger row, the line counts
and the status), so it lands whole or not at all. A second submit of
the same step, or a receive and a cancel sent at once, returns 409
`conflict` and books nothing. Each line sends `inventory.adjusted`
(reason `transfer_out` or `transfer_in`, with `location`). Audited as
`transfer.shipped`, `transfer.received`, `transfer.cancelled`, with
before and after per line.

### `GET /stock-counts`, `GET /stock-counts/{id}`

Newest first. Query: `status` (`draft`, `applied`, `cancelled`),
`location`, `limit`. Each count: `id`, `number` (`SC-0001`), `status`,
`location`, `location_name`, `scope`, `notes`, `line_count`,
`counted_count` and timestamps. One count adds `lines` (`id`,
`variant_id`, `sku`, `title`, `expected` (on hand when the count
started; after apply, just before it), `on_hand` (now), `counted` (null
until counted) and `variance` (what applying would move now; once
applied, what it moved)).

### `POST /stock-counts`

```json
{ "location": "default", "scope": { "kind": "vendor", "vendor": "Acme" } }
```

Starts a count (201) of every tracked, active item in the scope:
`{ "kind": "all" }` (the default), `{ "kind": "vendor", "vendor": "…" }`
or `{ "kind": "variants", "variant_ids": ["…"] }` (1–500). At most 5000
lines. Audited as `stock_count.created`.

### `PUT /stock-counts/{id}`

```json
{
  "lines": [
    { "sku": "TEE-M", "counted": 17 },
    { "line_id": "scl_…", "counted": null }
  ]
}
```

Saves counted quantities while the count is a draft. Lines are matched
by `line_id`, `variant_id` or `sku`; `null` clears a line. Lines left
out keep their value, so several people can count different shelves.
Optional `notes`.

### `POST /stock-counts/{id}/apply`, `POST /stock-counts/{id}/cancel`, `DELETE /stock-counts/{id}`

`apply` (body optional: `{ "note": "…" }`) sets on hand at the count's
location to the counted number for every counted line, as `count`
ledger rows (`ref_type` `stock_count`). Lines nobody counted stay as
they are; lines already matching write nothing. It is one batch and
books once (a second apply returns 409 `conflict`). The response adds
`changed_lines` and `moved_units`. Each changed line sends
`inventory.adjusted` (reason `count`). Audited as `stock_count.applied`
with before and after per line. `cancel` closes a draft without moving
stock. `DELETE` removes a draft or cancelled count; an applied count
stays (the ledger links to it). While Tonbab owns stock, every transfer
and count write returns 409 `conflict`.

### `GET /reports/low-stock`

Tracked, active variants at or below their reorder point (or the
store's line of 5 when none is set), furthest under first. Query:
`limit` (1–200, default 50). Returns `{ total, data: [{ sku,
variant_id, product_id, title, available, incoming, reorder_point,
reorder_qty, effective_reorder_point, suggested_qty, managed }] }`.
`available` and `incoming` (open purchase orders plus transfers in
transit) are summed over every location. `suggested_qty` is
`reorder_qty` when set, otherwise `max(1, 2 × reorder point − available
− incoming)`.

### `GET /reports/inventory-value`

What stock on hand is worth: on hand × cost per item. Query: `by`
(`location`, the default, or `vendor`) and, with `by=vendor`, an
optional `location`. Returns `{ by, location, currency: "THB", data:
[{ key, name, items, units, value_satang, items_without_cost }], totals:
{ … } }`. Only tracked items of products that are not archived, and
only levels above 0, count. Items without a cost count as 0 and are
counted in `items_without_cost`. Aggregated in SQL.

### `GET /reports/stock-movements`

The stock ledger across all items, newest first. Query: `from`, `to`
(`YYYY-MM-DD`, Bangkok days; default the last 30 days, at most 366),
`reason` (a ledger reason), `location`, `sku` (exact; unknown: 404
`sku_not_found`), `limit` (1–200, default 50), `cursor` (the previous
page's `next_cursor`). Returns `{ from, to, data: [{ id, created_at,
sku, variant_id, title, location, delta, reason, ref_type, ref_id,
ref_label, note }], has_more, next_cursor }`. The first page (no
`cursor`) also carries `summary: { movements, units_in, units_out,
by_reason: [...] }`. Keyset paging over the `created_at` index; the
ledger is never loaded whole.

### `GET /settings/cost-method`, `PUT /settings/cost-method`

How receiving a purchase order updates cost per item: `{ "method":
"average" }` (moving average, the default) or `"last"` (the latest unit
cost). `PUT` with the same body changes it (needs `inventory:write`);
any other value returns 400 `invalid_request`. Audited as
`settings.cost_method` with the method before. Costs already stored
stay; the method applies to receipts from then on.

## Reusing the logic

Route files are thin. The behaviour lives in `src/lib/server/admin-api/`,
so another surface (an MCP server, a connector, a CLI) can call the same
functions:

| Module            | What it holds                                                                  |
| ----------------- | ------------------------------------------------------------------------------ |
| `core.ts`         | `adminApi()` wrapper: key auth, rate limit, scope check, body limits, errors   |
| `idempotency.ts`  | `withIdempotency()` store and replay                                           |
| `pagination.ts`   | `parseListParams()`, cursor encode/decode, keyset `cursorWhere()`              |
| `orders.ts`       | `listOrders()`, `getOrderRow()`, `serializeOrders()`                           |
| `fulfillments.ts` | `parseFulfilBody()`, `fulfilOrder()`                                           |
| `catalog.ts`      | `listProducts()`, `getProduct()`, `listInventory()`, `setOnHand()`             |
| `stock.ts`        | `applyStock()`, `applyStockBulk()` (setOnHand + audit, webhook, back-in-stock) |

Scope names and `scopeAllows()` are in `src/lib/api-scopes.ts`. Response
shapes are pinned by the fixtures in `contracts/connectors/fixtures/`.

## Promotions

Discount endpoints for connectors (`discounts:read`, `discounts:write`):
create or update a promotion by its external id, add personal or bulk
codes (up to 500 per request, one result per item), disable codes,
pause or archive a promotion, read promotions, usage and the redemption
feed, and list collections to target. The wire shapes and rules are in
[`contracts/connectors/promotions.md`](../contracts/connectors/promotions.md),
with fixtures in `contracts/connectors/fixtures/`; the code is
`src/lib/server/admin-api/discounts.ts`. The Tonbab pairing includes
both scopes. Promotions pushed this way are evaluated by the promotions
engine only, never by the v1 single-discount path.
