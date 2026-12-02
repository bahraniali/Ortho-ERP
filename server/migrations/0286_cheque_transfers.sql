-- «مدیریت چک», step 2 (decisions/0328): a received cheque passed on to someone the clinic owes (endorsed «انتقال به
-- غیر»): one of the clinic's dental labs, a supplier, or another payee named in words. The same columns will name the
-- payee of the clinic's own cheques (step 3). Exactly one of lab, supplier or name is set when `payee_kind` is.
ALTER TABLE cheques
    ADD COLUMN payee_kind VARCHAR(20) NULL AFTER bank_account_id,
    ADD COLUMN payee_lab_id INT UNSIGNED NULL AFTER payee_kind,
    ADD COLUMN payee_supplier_id INT UNSIGNED NULL AFTER payee_lab_id,
    ADD COLUMN payee_name VARCHAR(120) NULL AFTER payee_supplier_id;
