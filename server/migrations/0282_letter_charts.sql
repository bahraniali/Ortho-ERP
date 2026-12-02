-- The odontogram on letters (decisions/0322, owner's ask 2026-11-12): each letter keeps the view of the chart its
-- template names (`chart_view`: normal or perio, «معمولی» by default) and, once sent, the picture of the
-- patient's chart as it was then (`chart_picture`: cleaned by lib/svg.ts and sealed), so the letter never changes
-- after it went. A draft shows the patient's current chart instead.
ALTER TABLE letters
    ADD COLUMN chart_view VARCHAR(10) NOT NULL DEFAULT 'normal' AFTER request,
    ADD COLUMN chart_picture MEDIUMTEXT NULL AFTER chart_view;
