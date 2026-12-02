-- «بسته‌های آماده» (decisions/0298): ready-made treatment plans set in Settings, e.g. «ایمپلنت کامل = جراحی +
-- اباتمنت + روکش». A template only prefills a plan's rows (service ids in order); it holds no price, doctor or tooth:
-- prices come from each treatment's own levels, the teeth and doctors from the plan.
CREATE TABLE IF NOT EXISTS plan_templates (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    name VARCHAR(120) NOT NULL,
    services JSON NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY plan_templates_clinic (clinic_id, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
