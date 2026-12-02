-- Calls Telefonchy reports (decisions/0140): the end-of-call record (CDR) and its call list carry
-- Telefonchy's own call id, kept apart from the Smart Call request id of a call the app placed, so
-- one call is one row however often it is reported. `connected_at` keeps calls from before the
-- connection from turning into enquiries; `synced_at` paces the worker's catch-up.
ALTER TABLE phone_calls ADD COLUMN IF NOT EXISTS call_ref VARCHAR(40) NULL;
ALTER TABLE phone_calls ADD UNIQUE KEY IF NOT EXISTS phone_calls_call_ref (clinic_id, call_ref);
ALTER TABLE telephony_settings ADD COLUMN IF NOT EXISTS connected_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE telephony_settings ADD COLUMN IF NOT EXISTS synced_at TIMESTAMP NULL;
