-- Offline sign-in on the desktop edition (decisions/0359): after each successful Core password sign-in
-- the clinic server keeps a bcrypt verifier of that password for 30 days, accepted only while Core
-- cannot be reached. Password-equivalent: never synced to the cloud mirror (sync's excluded list).
CREATE TABLE IF NOT EXISTS offline_verifiers (
  user_id INT UNSIGNED NOT NULL PRIMARY KEY,
  verifier VARCHAR(255) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL
);
