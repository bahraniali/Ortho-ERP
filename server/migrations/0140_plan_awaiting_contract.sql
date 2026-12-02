-- A treatment's installment plan can wait for the contract (decisions/0171): status
-- `awaiting_contract` (17 characters) did not fit the old VARCHAR(12).
ALTER TABLE payment_plans MODIFY status VARCHAR(20) NOT NULL DEFAULT 'active';
