-- Stock movements ledger (#368, part 1). Every change to
-- shop_inventory_levels.on_hand writes one row here in the same batch
-- (applyMovement() in src/plugins/shop/inventory-movements.ts), so for
-- every (variant, location) on_hand equals the sum of its deltas.
-- `reason` is free text validated in code (no CHECK), so new reasons
-- never need a table rebuild. History follows the variant: deleting a
-- variant deletes its rows, like its levels.
CREATE TABLE `shop_inventory_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`variant_id` text NOT NULL,
	`location_id` text DEFAULT 'default' NOT NULL,
	`delta` integer NOT NULL,
	`reason` text NOT NULL,
	`ref_type` text,
	`ref_id` text,
	`note` text,
	`actor_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`variant_id`) REFERENCES `shop_product_variants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `shop_inventory_movements_variant_idx` ON `shop_inventory_movements` (`variant_id`,`location_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `shop_inventory_movements_ref_idx` ON `shop_inventory_movements` (`ref_type`,`ref_id`);
--> statement-breakpoint
CREATE INDEX `shop_inventory_movements_created_idx` ON `shop_inventory_movements` (`created_at`);
--> statement-breakpoint
-- Backfill: one opening `count` row per existing level with stock, so
-- history starts balanced. Deterministic ids keep a re-run harmless.
INSERT OR IGNORE INTO `shop_inventory_movements`
	(`id`, `variant_id`, `location_id`, `delta`, `reason`, `note`, `created_at`)
SELECT
	'open_' || l.`item_id` || '_' || l.`location_id`,
	i.`variant_id`,
	l.`location_id`,
	l.`on_hand`,
	'count',
	'Opening balance',
	strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `shop_inventory_levels` l
JOIN `shop_inventory_items` i ON i.`id` = l.`item_id`
WHERE l.`on_hand` <> 0;
