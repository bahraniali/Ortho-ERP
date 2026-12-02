-- Commands from the cloud (desktop edition, decisions/0365, contract docs/desktop/contract.md §10). On a mirror,
-- whatever arrives from outside (a portal booking, a verified Zarinpal payment, a lead from Ortho.ir or Smile, a
-- photo from the patient app, a note written from home) is queued in sync_commands instead of being written; the
-- clinic server pulls each one, applies it through the existing domain functions and writes its outcome in
-- sync_command_results, which reaches the mirror by the ordinary change sync. sync_commands is mirror-local (never
-- captured); sync_command_results is captured.
CREATE TABLE IF NOT EXISTS sync_commands (
  id VARCHAR(32) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  clinic_id INT UNSIGNED NOT NULL,
  type VARCHAR(40) NOT NULL,
  payload_sealed LONGTEXT NOT NULL,
  idempotency_key VARCHAR(120) CHARACTER SET ascii NOT NULL,
  actor LONGTEXT NOT NULL,
  status VARCHAR(8) NOT NULL,
  file_path VARCHAR(255) NULL,
  created_at DATETIME(3) NOT NULL,
  taken_at DATETIME(3) NULL,
  UNIQUE KEY sync_commands_idem (clinic_id, idempotency_key),
  KEY sync_commands_pending (status, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sync_command_results (
  command_id VARCHAR(32) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  clinic_id INT UNSIGNED NOT NULL,
  type VARCHAR(40) NOT NULL,
  status VARCHAR(8) NOT NULL,
  result LONGTEXT NULL,
  reason VARCHAR(500) NULL,
  applied_at DATETIME(3) NOT NULL,
  KEY sync_command_results_clinic (clinic_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
