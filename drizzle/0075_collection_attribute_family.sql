-- Collection-level spec family (#194). NULL = no declared family: the
-- entry editor's spec panel stays unscoped, exactly as before. An entry
-- can still override it through entity_families (AttributeService.assignFamily).
-- Holds the family KEY, not its id, matching how the admin and the
-- service address families; an unknown key resolves to "no family".
ALTER TABLE `collections` ADD `attribute_family_key` text;
