-- Suppliers and purchase orders (#368, part 4). Additive only.
-- Receiving a purchase order writes `po_receive` movements through
-- applyMovement() (inventory-movements.ts) in the same batch as the line
-- and receipt rows, so the ledger stays balanced. Open orders (ordered,
-- partial) feed the Incoming column on Products › Inventory.
CREATE TABLE `shop_suppliers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`tax_id` text,
	`branch` text,
	`contact_name` text,
	`email` text,
	`phone` text,
	`address_json` text DEFAULT '{}' NOT NULL,
	`payment_terms` text,
	`notes` text,
	`active` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `shop_suppliers_name_idx` ON `shop_suppliers` (`name`);
--> statement-breakpoint
CREATE TABLE `shop_purchase_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`number` text NOT NULL,
	`supplier_id` text,
	`location_id` text DEFAULT 'default' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`expected_at` text,
	`currency` text DEFAULT 'THB' NOT NULL,
	`reference` text,
	`notes` text,
	`created_by` text,
	`ordered_at` text,
	`received_at` text,
	`closed_at` text,
	`cancelled_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`supplier_id`) REFERENCES `shop_suppliers`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_purchase_orders_number_idx` ON `shop_purchase_orders` (`number`);
--> statement-breakpoint
CREATE INDEX `shop_purchase_orders_status_idx` ON `shop_purchase_orders` (`status`, `created_at`);
--> statement-breakpoint
CREATE INDEX `shop_purchase_orders_supplier_idx` ON `shop_purchase_orders` (`supplier_id`);
--> statement-breakpoint
-- Lines keep a copy of the title and SKU, so an order still reads the
-- same after a variant is renamed or deleted (no FK on variant_id for
-- that reason). The CHECK stops a line being received twice over.
CREATE TABLE `shop_purchase_order_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`purchase_order_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`title` text NOT NULL,
	`sku` text,
	`qty_ordered` integer NOT NULL,
	`qty_received` integer DEFAULT 0 NOT NULL,
	`unit_cost_satang` integer,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`purchase_order_id`) REFERENCES `shop_purchase_orders`(`id`) ON UPDATE no action ON DELETE cascade,
	CHECK (`qty_ordered` > 0 AND `qty_received` >= 0 AND `qty_received` <= `qty_ordered`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_purchase_order_lines_variant_idx` ON `shop_purchase_order_lines` (`purchase_order_id`, `variant_id`);
--> statement-breakpoint
CREATE INDEX `shop_purchase_order_lines_variant_only_idx` ON `shop_purchase_order_lines` (`variant_id`);
--> statement-breakpoint
-- One row per receive. `seq` is unique per order, so two people saving
-- the same receive at once cannot both book it (the second batch fails
-- and rolls back whole).
CREATE TABLE `shop_purchase_order_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`purchase_order_id` text NOT NULL,
	`seq` integer NOT NULL,
	`units` integer NOT NULL,
	`note` text,
	`actor_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`purchase_order_id`) REFERENCES `shop_purchase_orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_purchase_order_receipts_seq_idx` ON `shop_purchase_order_receipts` (`purchase_order_id`, `seq`);
