-- Money columns that were INT UNSIGNED become BIGINT UNSIGNED (decisions/0043). INT stops at
-- 4,294,967,295 rials (about 430 million tomans), below a full orthodontic treatment's price in a
-- large clinic; a contract or a single payment above it would be refused or, worse, cut.
-- Amounts stay rials. Widening is lossless and keeps every existing row as it is.
ALTER TABLE payments MODIFY amount BIGINT UNSIGNED NOT NULL;
ALTER TABLE payment_plans MODIFY total BIGINT UNSIGNED NOT NULL;
ALTER TABLE plan_installments MODIFY amount BIGINT UNSIGNED NOT NULL;
ALTER TABLE appointment_types MODIFY fee BIGINT UNSIGNED NOT NULL DEFAULT 0;
