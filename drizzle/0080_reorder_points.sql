-- Reorder points (#368, part 6). Per variant, on the inventory item:
-- when available stock (all locations) falls to `reorder_point` or
-- below, the variant shows on Home › Low stock. NULL = use the store's
-- low-stock line. `reorder_qty` is what "Create PO for these" suggests
-- ordering; NULL = work it out from the reorder point. Additive only.
ALTER TABLE `shop_inventory_items` ADD `reorder_point` integer;
--> statement-breakpoint
ALTER TABLE `shop_inventory_items` ADD `reorder_qty` integer;
