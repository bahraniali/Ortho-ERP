-- «حساب لابراتوارها» and lab cost in the doctors' earnings (decisions/0203, part 2).
-- A percent rule takes its share after the lab's cost of the doctor's work unless switched off: a
-- crown's lab bill is not the clinic's income (decided by the development team under the owner's go
-- 2026-11-01; to review). A settlement keeps the lab cost it used, as it keeps the materials.
ALTER TABLE earning_rules ADD COLUMN deduct_lab TINYINT(1) NOT NULL DEFAULT 1 AFTER deduct_materials;
ALTER TABLE earning_settlements ADD COLUMN lab_cost BIGINT NOT NULL DEFAULT 0 AFTER materials;
