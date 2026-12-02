-- Messages to patients go through Ortho Core (Core decisions/0006): each clinic has one billing
-- account there, with a rial wallet the clinic tops up. The clinic keeps only Core's account id.
ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS core_account_id CHAR(36) NULL AFTER card_holder;
