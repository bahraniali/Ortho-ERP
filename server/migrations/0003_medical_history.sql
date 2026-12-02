-- Medical history: each clinic keeps its own question list; a patient's answers are one
-- encrypted JSON document (src/lib/crypto.ts). A clinician's review is recorded separately so
-- process prerequisites can require a reviewed history.
CREATE TABLE IF NOT EXISTS medical_items (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    code VARCHAR(40) NOT NULL,
    label VARCHAR(150) NOT NULL,
    hint VARCHAR(300) NULL,
    kind VARCHAR(10) NOT NULL DEFAULT 'yes_no',
    severity VARCHAR(10) NOT NULL DEFAULT 'warn',
    sort SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    UNIQUE KEY medical_items_code (clinic_id, code),
    CONSTRAINT medical_items_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS patient_medical (
    patient_id INT UNSIGNED NOT NULL PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    answers MEDIUMTEXT NOT NULL,
    updated_by INT UNSIGNED NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_by INT UNSIGNED NULL,
    reviewed_at TIMESTAMP NULL,
    KEY patient_medical_clinic (clinic_id),
    CONSTRAINT patient_medical_patient_fk FOREIGN KEY (patient_id) REFERENCES patients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Clinics created before this migration get the starter list.
INSERT IGNORE INTO medical_items (clinic_id, code, label, hint, kind, severity, sort)
SELECT c.id, s.code, s.label, s.hint, s.kind, s.severity, s.sort FROM clinics c CROSS JOIN (
    SELECT 'heart_prophylaxis' AS code, 'بیماری قلبی یا دریچه مصنوعی (نیاز به آنتی‌بیوتیک پیشگیری)' AS label, 'پیش از کارهای خون‌ریزی‌دار با پزشک معالج هماهنگ شود.' AS hint, 'yes_no' AS kind, 'critical' AS severity, 1 AS sort
    UNION ALL SELECT 'bleeding', 'اختلال انعقادی یا مصرف داروی رقیق‌کننده خون', NULL, 'yes_no', 'critical', 2
    UNION ALL SELECT 'bisphosphonates', 'مصرف بیس‌فسفونات (مثل آلندرونات)', 'حرکت دندان کند می‌شود؛ خطر استئونکروز.', 'yes_no', 'critical', 3
    UNION ALL SELECT 'pregnancy', 'بارداری یا احتمال بارداری', 'پیش از رادیوگرافی بررسی شود.', 'yes_no', 'warn', 4
    UNION ALL SELECT 'nickel_allergy', 'حساسیت به نیکل یا فلز', 'از براکت و سیم بدون نیکل استفاده شود.', 'yes_no', 'warn', 5
    UNION ALL SELECT 'latex_allergy', 'حساسیت به لاتکس', 'دستکش و کش بدون لاتکس.', 'yes_no', 'warn', 6
    UNION ALL SELECT 'diabetes', 'دیابت', NULL, 'yes_no', 'warn', 7
    UNION ALL SELECT 'epilepsy', 'صرع', NULL, 'yes_no', 'warn', 8
    UNION ALL SELECT 'medications', 'داروهای مصرفی فعلی', NULL, 'text', 'info', 9
    UNION ALL SELECT 'other', 'بیماری یا حساسیت دیگر', NULL, 'text', 'info', 10
) s
