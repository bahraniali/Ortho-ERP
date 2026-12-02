-- «تعداد × فی» (decisions/0304, owner's decision 2026-11-10): a treatment's price is its level's unit price (per
-- treatment, tooth or arch; the unit lives in the service's versioned definition) times its quantity. Additive only:
-- every existing treatment and plan row has quantity 1, which is what it was priced at, so no amount, cover, ledger
-- entry or instalment plan changes.
ALTER TABLE patient_treatments ADD COLUMN quantity SMALLINT UNSIGNED NOT NULL DEFAULT 1 AFTER teeth;

-- A planned row's units (its teeth for «هر دندان»), frozen with its money at «شروع طرح».
ALTER TABLE treatment_plan_rows ADD COLUMN quantity SMALLINT UNSIGNED NOT NULL DEFAULT 1 AFTER level;
