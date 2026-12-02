-- Critical items (phase 7.6, decisions/0098).
-- inventory_items.is_critical: the manager marks an item without which a visit cannot be done (the
--   bonding agent of a bonding visit). A booking whose kit would leave such an item short by that day
--   is stopped; every other shortage only warns.
ALTER TABLE inventory_items ADD COLUMN is_critical TINYINT(1) NOT NULL DEFAULT 0 AFTER measure;
