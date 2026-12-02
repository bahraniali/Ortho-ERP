-- «پروندهٔ درمان», phase D2 (decisions/0307, owner's decision 2 of 2026-11-10): orthodontics may be a row of the
-- file, and «پیشنهاد درمان» merges into the file.
--
-- Additive only: every existing row reads `general` with no alternative levels and no extras, every file's discount
-- reads approved (it was saved within its editor's cap, decisions/0298). No amount, cover, ledger entry, instalment
-- plan, offer or treatment changes; running orthodontic treatments and their periodic bundles are untouched.
ALTER TABLE treatment_plan_rows
    -- general | periodic: a periodic row (orthodontics) starts in its own periodic bundle with its own contract and
    -- instalments (treatments/periodicRows.ts); the file only shows it, orders it and counts it in its total.
    ADD COLUMN kind VARCHAR(10) NOT NULL DEFAULT 'general' AFTER origin,
    -- «گزینه‌ها» (offers' levels, decisions/0188): the levels of the row's treatment offered to the patient beside
    -- `level`, the one chosen now; NULL = only `level`.
    ADD COLUMN levels JSON NULL AFTER level,
    -- «خدمات جانبی» planned with the row ([{key, qty}], offers' extras, decisions/0131); NULL = none.
    ADD COLUMN extras JSON NULL AFTER levels,
    -- When the patient chose the row's level in the patient app (offers' «انتخاب در اپ»); NULL when the desk did.
    ADD COLUMN chosen_in_app_at TIMESTAMP NULL AFTER extras;

ALTER TABLE treatment_bundles
    -- A package discount above its editor's cap waits for someone whose cap covers it (offers' rule, decisions/0132),
    -- instead of being refused; the file cannot be activated while it waits.
    ADD COLUMN discount_awaiting TINYINT(1) NOT NULL DEFAULT 0 AFTER discount_reason,
    ADD COLUMN discount_approved_by INT UNSIGNED NULL AFTER discount_awaiting,
    ADD COLUMN discount_approved_at TIMESTAMP NULL AFTER discount_approved_by;
