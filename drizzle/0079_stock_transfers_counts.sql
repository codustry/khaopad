-- Transfers and stock counts (#368, part 5). Additive only.
-- Shipping a transfer writes `transfer_out` movements at the source and
-- receiving writes `transfer_in` at the destination, each through
-- movementStatements() (inventory-movements.ts) in ONE batch with the
-- line and status rows. Applying a count writes `count` movements the
-- same way. So the ledger stays balanced.
CREATE TABLE `shop_stock_transfers` (
	`id` text PRIMARY KEY NOT NULL,
	`number` text NOT NULL,
	`from_location_id` text NOT NULL,
	`to_location_id` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`reference` text,
	`notes` text,
	`created_by` text,
	`shipped_at` text,
	`received_at` text,
	`cancelled_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CHECK (`from_location_id` <> `to_location_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_stock_transfers_number_idx` ON `shop_stock_transfers` (`number`);
--> statement-breakpoint
CREATE INDEX `shop_stock_transfers_status_idx` ON `shop_stock_transfers` (`status`, `created_at`);
--> statement-breakpoint
-- Lines keep a copy of the title and SKU (no FK on variant_id), like
-- purchase order lines. qty_shipped / qty_received are set from the
-- ledger row inside the batch; NOT NULL makes the batch fail whole if a
-- movement could not be written (not enough stock at the source).
CREATE TABLE `shop_stock_transfer_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`transfer_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`title` text NOT NULL,
	`sku` text,
	`qty` integer NOT NULL,
	`qty_shipped` integer DEFAULT 0 NOT NULL,
	`qty_received` integer DEFAULT 0 NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`transfer_id`) REFERENCES `shop_stock_transfers`(`id`) ON UPDATE no action ON DELETE cascade,
	CHECK (`qty` > 0 AND `qty_shipped` >= 0 AND `qty_shipped` <= `qty` AND `qty_received` >= 0 AND `qty_received` <= `qty_shipped`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_stock_transfer_lines_variant_idx` ON `shop_stock_transfer_lines` (`transfer_id`, `variant_id`);
--> statement-breakpoint
CREATE INDEX `shop_stock_transfer_lines_variant_only_idx` ON `shop_stock_transfer_lines` (`variant_id`);
--> statement-breakpoint
CREATE TABLE `shop_stock_counts` (
	`id` text PRIMARY KEY NOT NULL,
	`number` text NOT NULL,
	`location_id` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`scope_json` text DEFAULT '{}' NOT NULL,
	`notes` text,
	`created_by` text,
	`applied_at` text,
	`cancelled_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_stock_counts_number_idx` ON `shop_stock_counts` (`number`);
--> statement-breakpoint
CREATE INDEX `shop_stock_counts_status_idx` ON `shop_stock_counts` (`status`, `created_at`);
--> statement-breakpoint
-- `expected` is on hand when the count started; `counted` stays NULL
-- until someone counts the line (uncounted lines are not applied).
-- `applied_delta` is what the `count` movement moved.
CREATE TABLE `shop_stock_count_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`count_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`title` text NOT NULL,
	`sku` text,
	`expected` integer DEFAULT 0 NOT NULL,
	`counted` integer,
	`applied_delta` integer,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`count_id`) REFERENCES `shop_stock_counts`(`id`) ON UPDATE no action ON DELETE cascade,
	CHECK (`counted` IS NULL OR `counted` >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_stock_count_lines_variant_idx` ON `shop_stock_count_lines` (`count_id`, `variant_id`);
--> statement-breakpoint
-- One row per step (transfer shipped / received / cancelled, count
-- applied / cancelled). `step` is the status the document left, unique
-- per document, and the row is written first in the batch. So a double
-- submit, or two different steps from the same status at once (receive
-- and cancel), book once: the second batch fails on this index and
-- rolls back whole.
CREATE TABLE `shop_stock_doc_events` (
	`id` text PRIMARY KEY NOT NULL,
	`doc_type` text NOT NULL,
	`doc_id` text NOT NULL,
	`step` text NOT NULL,
	`kind` text NOT NULL,
	`units` integer DEFAULT 0 NOT NULL,
	`note` text,
	`actor_id` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_stock_doc_events_step_idx` ON `shop_stock_doc_events` (`doc_type`, `doc_id`, `step`);
