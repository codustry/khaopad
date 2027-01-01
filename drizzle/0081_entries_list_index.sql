-- Admin entry list paging (collection entries, newest first).
-- entries_collection_status_idx serves a status tab; the "All" tab had
-- no index matching ORDER BY updated_at, so every page sorted the whole
-- collection. `id` is the tie-breaker: imported rows often share one
-- updated_at, and OFFSET paging needs a total order to be stable.
CREATE INDEX IF NOT EXISTS `entries_collection_updated_idx` ON `entries` (`collection_id`,`updated_at`,`id`);
