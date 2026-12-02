-- Ortho Smile's signed calls (decisions/0038): each call's nonce is taken once, insert-first on the
-- primary key, so a captured call cannot be sent again inside the five-minute window. A system
-- table like web_sessions: nonces belong to Smile's link, not to one clinic, so no clinic_id.
-- Rows older than the window are deleted as new calls arrive (domain/smile/smile.ts takeSmileNonce).
CREATE TABLE IF NOT EXISTS smile_nonces (
    nonce VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    seen_at DATETIME(3) NOT NULL,
    KEY smile_nonces_seen (seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
