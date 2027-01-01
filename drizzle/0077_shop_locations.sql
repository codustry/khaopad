-- Stock locations (#368, part 3). shop_inventory_levels.location_id has
-- existed since 0013 (always 'default'); this gives it a table. The
-- seeded row keeps the id 'default' so every existing level and ledger
-- row belongs to it. Exactly one default (partial unique index); the
-- default is where checkout reserves stock.
CREATE TABLE `shop_locations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`address_json` text DEFAULT '{}' NOT NULL,
	`is_default` integer DEFAULT 0 NOT NULL,
	`fulfils_online` integer DEFAULT 1 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_locations_one_default` ON `shop_locations` (`is_default`) WHERE `is_default` = 1;
--> statement-breakpoint
INSERT OR IGNORE INTO `shop_locations` (`id`, `name`, `address_json`, `is_default`, `fulfils_online`, `active`, `position`, `created_at`, `updated_at`)
VALUES ('default', 'Main location', '{}', 1, 1, 1, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
--> statement-breakpoint
-- Where each checkout hold was taken, so releasing or committing it
-- moves the same location's counters even after the default changes.
ALTER TABLE `shop_inventory_reservations` ADD `location_id` text DEFAULT 'default' NOT NULL;
--> statement-breakpoint
CREATE INDEX `shop_inventory_levels_location_idx` ON `shop_inventory_levels` (`location_id`);
