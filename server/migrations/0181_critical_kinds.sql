-- «حیاتی» on the «نوع ماده», not the brand (phase 5.3, decisions/0217): a visit cannot be done without
-- the material, whichever brand is on the shelf, so one brand running out no longer stops a booking while
-- another brand of the kind is there. A kind is critical when any of its items was.
ALTER TABLE material_kinds ADD COLUMN is_critical TINYINT(1) NOT NULL DEFAULT 0 AFTER usage_unit;

UPDATE material_kinds k
JOIN (SELECT kind_id, MAX(is_critical) AS critical FROM inventory_items GROUP BY kind_id) i ON i.kind_id = k.id
SET k.is_critical = i.critical;

ALTER TABLE inventory_items DROP COLUMN is_critical;
