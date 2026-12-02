-- «باشگاه بیماران» (decisions/0335, phase 3 of the plan of 2026-11-13): points for what the clinic wants (a visit on
-- time, an installment on time, a friend who started treatment, an answered survey), levels by points earned, and
-- rewards spent from the balance. Built on «تشویق و جریمه»: a discount reward reaches the ledger only through finance's
-- approval of an incentive suggestion (decisions/0080). Off until the clinic switches it on.
-- club_settings: one row per clinic; `points` and `levels` are JSON; events before `enabled_at` earn nothing.
-- club_rewards: what points buy: a discount in rials or a service given free; switched off, never deleted.
-- club_points: the ledger of points, + earned / - spent / + refunded; `subject` names each entry once.
CREATE TABLE IF NOT EXISTS club_settings (
    clinic_id INT UNSIGNED NOT NULL PRIMARY KEY,
    enabled TINYINT(1) NOT NULL DEFAULT 0,
    enabled_at DATETIME NULL,
    points TEXT NOT NULL,
    levels TEXT NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS club_rewards (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    title VARCHAR(120) NOT NULL,
    cost INT UNSIGNED NOT NULL,
    kind VARCHAR(10) NOT NULL,
    amount BIGINT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY club_rewards_clinic (clinic_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS club_points (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    patient_id INT UNSIGNED NOT NULL,
    delta INT NOT NULL,
    subject VARCHAR(64) NOT NULL,
    detail VARCHAR(200) NOT NULL,
    reward_id INT UNSIGNED NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY club_points_subject (clinic_id, subject),
    KEY club_points_patient (clinic_id, patient_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
