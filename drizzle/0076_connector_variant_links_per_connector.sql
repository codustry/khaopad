-- Scope connector_variant_links to one connector (#404).
--
-- 0062 made variant_id unique across every connector. Link rows stay
-- after a disconnect (history), so pairing again, which makes a new
-- connector id, hit that index on the first SKU match. Now a variant
-- can have one link per connector. Links whose connector is
-- disconnected are history: the sync engine ignores them.
--
-- Safe on existing data: the old index was stricter than the new one,
-- so no row can break it and nothing needs deduping. Rows are kept.
DROP INDEX IF EXISTS `connector_variant_links_variant_idx`;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `connector_variant_links_connector_variant_idx` ON `connector_variant_links` (`connector_id`,`variant_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `connector_variant_links_by_variant_idx` ON `connector_variant_links` (`variant_id`);
