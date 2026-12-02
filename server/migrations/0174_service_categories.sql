-- «درخت درمان» (decisions/0207, owner's ask 2026-11-02): treatments sit in a tree of categories
-- (category → subcategory → …) instead of one fixed branch each. A top-level category carries the branch
-- of dentistry (`branch`, the codes of domain/services/branches.ts) that every treatment under it keeps in
-- services.category, so the patient page, letters and the calendar keep working unchanged.
CREATE TABLE IF NOT EXISTS service_categories (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    clinic_id INT UNSIGNED NOT NULL,
    parent_id INT UNSIGNED NULL,
    name VARCHAR(80) NOT NULL,
    branch VARCHAR(24) NOT NULL,
    sort INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY service_categories_parent (clinic_id, parent_id),
    CONSTRAINT service_categories_clinic_fk FOREIGN KEY (clinic_id) REFERENCES clinics (id),
    CONSTRAINT service_categories_parent_fk FOREIGN KEY (parent_id) REFERENCES service_categories (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE services ADD COLUMN category_id INT UNSIGNED NULL AFTER category,
    ADD CONSTRAINT services_category_fk FOREIGN KEY (category_id) REFERENCES service_categories (id);

-- One top-level category per branch a clinic's services already use, named as the branch is shown.
INSERT INTO service_categories (clinic_id, parent_id, name, branch, sort)
SELECT DISTINCT s.clinic_id, NULL,
    CASE s.category
        WHEN 'ortho' THEN 'ارتودنسی' WHEN 'restorative' THEN 'ترمیمی' WHEN 'endo' THEN 'درمان ریشه'
        WHEN 'perio' THEN 'پریودنتال' WHEN 'implant' THEN 'ایمپلنت' WHEN 'surgery' THEN 'جراحی'
        WHEN 'prostho' THEN 'پروتز' WHEN 'pediatric' THEN 'کودکان' WHEN 'cosmetic' THEN 'زیبایی'
        ELSE 'عمومی' END,
    s.category,
    CASE s.category
        WHEN 'ortho' THEN 1 WHEN 'restorative' THEN 2 WHEN 'endo' THEN 3 WHEN 'perio' THEN 4 WHEN 'implant' THEN 5
        WHEN 'surgery' THEN 6 WHEN 'prostho' THEN 7 WHEN 'pediatric' THEN 8 WHEN 'cosmetic' THEN 9 ELSE 10 END
FROM services s;

UPDATE services s
JOIN service_categories c ON c.clinic_id = s.clinic_id AND c.parent_id IS NULL AND c.branch = s.category
SET s.category_id = c.id;
