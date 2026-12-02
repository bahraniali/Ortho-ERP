-- clinics.branches: the branches of dentistry the practice works in («رشته‌های درمانی مطب», decisions/0280,
-- owner's «موافقم» 2026-11-08). A JSON list of codes from domain/services/branches.ts; `general` is always on.
-- Orthodontics is on only when listed, so every orthodontic screen, visit type and action follows this switch.
-- Existing clinics keep everything they have: orthodontics on, plus every branch they already have a treatment in.
ALTER TABLE clinics ADD COLUMN IF NOT EXISTS branches VARCHAR(255) NULL;
UPDATE clinics c
SET c.branches = CONCAT(
    '["general","ortho"',
    IFNULL((SELECT CONCAT(',"', GROUP_CONCAT(DISTINCT s.category ORDER BY s.category SEPARATOR '","'), '"') FROM services s WHERE s.clinic_id = c.id AND s.category NOT IN ('general', 'ortho')), ''),
    ']'
)
WHERE c.branches IS NULL;
