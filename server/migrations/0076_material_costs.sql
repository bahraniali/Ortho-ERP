-- Material costs in doctor earnings and per treatment (phase 7.8, decisions/0100).
-- earning_rules.deduct_materials: the doctor's percent is taken from the base minus the cost of the
--   stock their signed sessions used (the ledger's moving-average cost).
-- earning_settlements.materials: that cost in the settled period, kept with the other figures.
ALTER TABLE earning_rules ADD COLUMN deduct_materials TINYINT(1) NOT NULL DEFAULT 0 AFTER percent_bp;
ALTER TABLE earning_settlements ADD COLUMN materials BIGINT NOT NULL DEFAULT 0 AFTER collected;
