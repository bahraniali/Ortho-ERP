-- Every value a policy ever had (decisions/0271, owner's decision 2026-11-08: a change applies to decisions made
-- after it, never to what a contract or an offer already holds). `setPolicy` adds a row with each change, in the same
-- transaction as `policy_values`; a cleared service or appointment-type value is a row with value NULL. Rows are only
-- added, so «which value applied on that day» is the newest row of the scope at or before it. Today's values are
-- copied in once, effective from their last change.
CREATE TABLE IF NOT EXISTS policy_history (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    scope VARCHAR(20) NOT NULL,
    scope_id INT UNSIGNED NOT NULL DEFAULT 0,
    `key` VARCHAR(64) NOT NULL,
    value JSON NULL,
    effective_from TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    set_by INT UNSIGNED NULL,
    KEY policy_history_lookup (clinic_id, `key`, scope, scope_id, effective_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO policy_history (clinic_id, scope, scope_id, `key`, value, effective_from, set_by)
SELECT v.clinic_id, v.scope, v.scope_id, v.`key`, v.value, v.updated_at, v.updated_by
FROM policy_values v
WHERE NOT EXISTS (SELECT 1 FROM policy_history h WHERE h.clinic_id = v.clinic_id AND h.scope = v.scope AND h.scope_id = v.scope_id AND h.`key` = v.`key`);
