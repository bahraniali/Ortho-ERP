-- Row change capture for the desktop edition's sync (docs/decisions/0361, contract §5): MariaDB triggers made by
-- server/src/domain/sync/capture.ts write one row here per inserted, updated or deleted row of every captured
-- table, in the writer's own transaction, while the clinic server is a `primary`. seq is the order the mirror
-- applies them in. The triggers are not made here: they follow the schema and the mode, so the server makes them
-- after its migrations.
CREATE TABLE IF NOT EXISTS sync_log (
  seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  table_name VARCHAR(64) CHARACTER SET ascii NOT NULL,
  pk LONGTEXT NOT NULL,
  op VARCHAR(6) CHARACTER SET ascii NOT NULL,
  row_data LONGTEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY sync_log_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
