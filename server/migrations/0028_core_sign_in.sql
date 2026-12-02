-- Sign-in through Ortho Core (decisions/0031, spec «ورود از راه Core» K1 and K4).
-- users.core_linked_at: when the clinic first saw this person hold a password in Core (a password
-- sign-in through Core, a lazy migration, or a manager setting it there). It feeds the "who still
-- has to move" count and tells the staff list that the person can sign in with a password even
-- though users.password_hash is NULL (only Core holds it after the move, owner's decision 2026-10-25).
ALTER TABLE users ADD COLUMN IF NOT EXISTS core_linked_at DATETIME NULL AFTER platform_sub;

-- One-time sign-in links made on the server by `ortho-clinic-cli login-link <mobile>` while Core
-- is down (spec §8 option «الف»). Only a SHA-256 of the token is kept; a link works once, for ten
-- minutes. Server-wide like users: a person is not tied to one clinic, so no clinic_id.
CREATE TABLE IF NOT EXISTS login_links (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY login_links_token (token_hash),
    KEY login_links_user (user_id),
    CONSTRAINT login_links_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
