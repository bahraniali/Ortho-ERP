-- Handing work over (decisions/0324, owner's go 2026-11-13: «باید بتونیم کل کار یک یوزر رو به یک یا چند نفر تغییر بدیم»;
-- «در مرخصی، کارهای تازه خودکار به جانشین برسد؟ بله»).

-- A staff member's leave as the task list sees it: from one day to another, with a stand-in (none: back to everyone of
-- their role). The worker starts it on its first day (their open tasks go to the stand-in) and ends it after its last
-- day (what the stand-in did not take on goes back). `started_at` and `ended_at` make each step happen once.
CREATE TABLE IF NOT EXISTS staff_absences (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    staff_id INT UNSIGNED NOT NULL,
    from_day DATE NOT NULL,
    to_day DATE NOT NULL,
    stand_in_staff_id INT UNSIGNED NULL,
    note VARCHAR(200) NULL,
    started_at TIMESTAMP NULL,
    ended_at TIMESTAMP NULL,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY staff_absences_staff (clinic_id, staff_id, to_day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The staff member a task belongs to while someone covers for them; NULL for every other task. Cleared when anyone
-- takes the task on by their own act (claim, referral, the manager's move), so only untouched work goes back.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS covering_for INT UNSIGNED NULL AFTER assignee_staff_id;
