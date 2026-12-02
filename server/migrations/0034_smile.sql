-- «لبخند ارتو» (Ortho Smile, decisions/0037): a clinic may list itself in Smile's lead form, so
-- people who made a smile preview there and chose this clinic arrive in «سرنخ‌ها» (source `smile`),
-- and, with Core's `smile_widget` module, put Smile on its own site.
-- smile_listed: the switch «نمایش در لبخند ارتو»; off by default, the clinic opts in.
-- smile_treatments: JSON list of the treatment keys the clinic accepts (NULL = the orthodontic ones).
-- smile_widget_key_hash: SHA-256 of the widget key, shown once to the clinic; Smile receives only the hash.
-- smile_widget_origins: JSON list of the sites (https://…) allowed to frame the widget.
ALTER TABLE clinics
    ADD COLUMN IF NOT EXISTS smile_listed TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS smile_treatments JSON NULL,
    ADD COLUMN IF NOT EXISTS smile_widget_key_hash CHAR(64) NULL,
    ADD COLUMN IF NOT EXISTS smile_widget_origins JSON NULL;
