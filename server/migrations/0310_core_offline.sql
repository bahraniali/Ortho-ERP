-- Ortho Core while offline (desktop edition, decisions/0360, contract docs/desktop/contract.md §9).
-- core_cache: the last answer Core gave for modules and the packages on sale, so a clinic server
-- that lost the internet (or a mirror, which never asks Core for these) keeps using it; valid 14
-- days, then a warning, never a block. Captured by sync: the mirror reads it.
CREATE TABLE IF NOT EXISTS core_cache (
  cache_key VARCHAR(190) CHARACTER SET ascii NOT NULL PRIMARY KEY,
  clinic_id INT UNSIGNED NULL,
  body LONGTEXT NOT NULL,
  fetched_at DATETIME(3) NOT NULL,
  KEY core_cache_clinic (clinic_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- core_outbox: messages to patients that could not reach Core, sent later by the worker with the
-- same idempotency key (so Core charges them once). Text sealed with APP_KEY. Excluded from sync:
-- writer-only machinery.
CREATE TABLE IF NOT EXISTS core_outbox (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  clinic_id INT UNSIGNED NOT NULL,
  idempotency_key VARCHAR(120) CHARACTER SET ascii NOT NULL UNIQUE,
  message_sealed LONGTEXT NOT NULL,
  status VARCHAR(8) NOT NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(3) NOT NULL,
  last_error VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL,
  sent_at DATETIME(3) NULL,
  KEY core_outbox_due (status, next_attempt_at),
  KEY core_outbox_clinic (clinic_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
