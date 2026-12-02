-- What each companion of a patient may do (decisions/0200): get the clinic's messages when the patient has
-- no mobile, sign as legal guardian, be the first one called. can_book and can_pay already exist.
ALTER TABLE guardians
    ADD COLUMN receives_messages TINYINT(1) NOT NULL DEFAULT 1 AFTER can_pay,
    ADD COLUMN is_legal TINYINT(1) NOT NULL DEFAULT 0 AFTER receives_messages,
    ADD COLUMN is_primary TINYINT(1) NOT NULL DEFAULT 0 AFTER is_legal;
