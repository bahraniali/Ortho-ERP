-- The standard orthodontic photo series (phase 3.3, decisions/0066): `view` names which of the eight
-- standard pictures a photo is (extra_front, extra_smile, extra_profile, intra_front, intra_right,
-- intra_left, occlusal_upper, occlusal_lower). NULL for any other document or a photo outside the series.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS view VARCHAR(16) NULL AFTER phase;
