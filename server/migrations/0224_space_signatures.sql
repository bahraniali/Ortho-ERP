-- Ortho Space's signed calls (decisions/0027): the signature covers only the timestamp and the body,
-- not the action, so each signature is taken once, insert-first on the primary key. A captured call
-- can then be neither sent again nor sent to another action (a link body to /unlink) inside the
-- five-minute window (security audit 2026-11-09). A system table like smile_nonces: no clinic_id.
-- Rows older than the window are deleted as new calls arrive (domain/space/link.ts takeSpaceSignature).
CREATE TABLE IF NOT EXISTS space_signatures (
    signature CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    seen_at DATETIME(3) NOT NULL,
    KEY space_signatures_seen (seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
