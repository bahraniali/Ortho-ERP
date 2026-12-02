-- The money of «پروندهٔ درمان» (decisions/0306, owner's decision 2 of 2026-11-10: «ONE contract for the file; ONE
-- instalment plan for the non-orthodontic treatments activated together»; review 2026-11-10, sales.md and pm-reply.md:
-- the priced proposal before start, with a validity date and its funnel stage).
--
-- Additive only: no amount, cover, ledger entry, instalment plan or running treatment changes.

-- «ارائهٔ طرح»: the priced document given to the patient before anything starts. Its rows are a snapshot of the
-- file's open rows priced that day (`snapshot`: per row its fingerprint and price), so the clinic's price holds until
-- `valid_until`; a re-price after it is a new proposal. `status`: open (no answer yet), accepted (a row accepted or
-- started), declined (every row answered, none taken), superseded (a newer proposal of the same file).
CREATE TABLE IF NOT EXISTS plan_proposals (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    bundle_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'open',
    valid_until DATE NOT NULL,
    -- Rials: the rows' prices, the insurers' part, the package discount and what the patient pays.
    amount BIGINT UNSIGNED NOT NULL DEFAULT 0,
    insurance BIGINT UNSIGNED NOT NULL DEFAULT 0,
    discount BIGINT UNSIGNED NOT NULL DEFAULT 0,
    payable BIGINT UNSIGNED NOT NULL DEFAULT 0,
    snapshot JSON NOT NULL,
    -- The ready payment options shown on it (plan.instalments policy), as computed that day.
    options JSON NOT NULL,
    -- The page kept in the patient's documents (the app lists it; print or save as PDF from there).
    document_id INT UNSIGNED NULL,
    proposed_by INT UNSIGNED NULL,
    proposed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    closed_at TIMESTAMP NULL,
    KEY plan_proposals_bundle (clinic_id, bundle_id, id),
    KEY plan_proposals_day (clinic_id, proposed_at),
    CONSTRAINT plan_proposals_bundle_fk FOREIGN KEY (bundle_id) REFERENCES treatment_bundles (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One contract per file: the rows of one `contract_part` share a contract; a later part is an annex
-- («الحاقیهٔ قرارداد») because the earlier part's contract was already signed. NULL: a row with a contract of its own
-- (a treatment started alone before this decision, or a migrated row), as before. Every started row of origin `plan`
-- was already one contract (decisions/0298), so it reads part 1 — exactly the siblings it had.
ALTER TABLE treatment_plan_rows ADD COLUMN contract_part SMALLINT UNSIGNED NULL AFTER payment_plan_id;
UPDATE treatment_plan_rows SET contract_part = 1 WHERE origin = 'plan' AND treatment_id IS NOT NULL;

-- «نقدی با تخفیف»: the part of an instalment plan's discount the chosen payment option gave, so the file's package
-- discount (given once, plans.ts discountLeft) is not taken by it. 0 for every plan before this.
ALTER TABLE payment_plans ADD COLUMN cash_discount BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER total;
