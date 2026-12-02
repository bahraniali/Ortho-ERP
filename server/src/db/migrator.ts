/**
 * The schema's migrations: the app's SQL files in server/migrations, then each plugin's (decisions/0354), each applied
 * once and recorded in `app_migrations`.
 *
 * Rules it guarantees: files run in name order, the app's before any plugin's; a file is never applied twice.
 * Never: roll back, or edit a migration that already ran (a later file changes it instead).
 */
import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'kysely';
import { SERVER_ROOT } from '../config.js';
import type { ClinicPlugin } from '../plugins/api.js';
import { installedPlugins } from '../plugins/registry.js';
import type { Db } from './index.js';

export const MIGRATIONS_DIR = path.join(SERVER_ROOT, 'migrations');

/** One migration: the name recorded in `app_migrations` and the SQL file's path. */
export interface MigrationEntry {
    name: string;
    path: string;
}

function sqlFiles(dir: string): string[] {
    return fs.readdirSync(dir).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
}

/**
 * Every migration in the order it runs: the app's own, then each plugin's in the registry's order, named
 * `<plugin>/<file>` so plugins may number theirs alike (decisions/0354). A plugin's tables may thus rely on the
 * app's but never the other way round.
 */
export function migrationEntries(plugins: readonly ClinicPlugin[] = installedPlugins()): MigrationEntry[] {
    const own = sqlFiles(MIGRATIONS_DIR).map((f) => ({ name: f.replace(/\.sql$/, ''), path: path.join(MIGRATIONS_DIR, f) }));
    const theirs = plugins.flatMap((p) => (p.migrations ? sqlFiles(p.migrations).map((f) => ({ name: `${p.key}/${f.replace(/\.sql$/, '')}`, path: path.join(p.migrations!, f) })) : []));
    return [...own, ...theirs];
}

async function ensureTable(db: Db): Promise<void> {
    await sql`CREATE TABLE IF NOT EXISTS app_migrations (
        name VARCHAR(190) NOT NULL PRIMARY KEY,
        ran_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`.execute(db);
}

export async function ranMigrations(db: Db): Promise<string[]> {
    await ensureTable(db);
    const r = await sql<{ name: string }>`SELECT name FROM app_migrations ORDER BY name`.execute(db);
    return r.rows.map((x) => x.name);
}

function statements(text: string): string[] {
    return text
        .split(/;\s*\n/)
        .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
        .filter(Boolean);
}

/**
 * Apply pending migrations in order: the app's, then the plugins' (this build's unless `plugins` is given). Returns
 * the names applied. Throws the first failing statement's error; the files before it stay applied.
 */
export async function migrate(db: Db, log: (msg: string) => void = () => {}, plugins: readonly ClinicPlugin[] = installedPlugins()): Promise<string[]> {
    const ran = new Set(await ranMigrations(db));
    const applied: string[] = [];
    for (const { name, path: file } of migrationEntries(plugins)) {
        if (ran.has(name)) continue;
        // DDL commits implicitly in MariaDB, so each file is written to be re-runnable (IF NOT EXISTS).
        await db.connection().execute(async (conn) => {
            await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(conn);
            try {
                for (const stmt of statements(fs.readFileSync(file, 'utf8'))) await sql.raw(stmt).execute(conn);
            } finally {
                await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(conn);
            }
        });
        await sql`INSERT INTO app_migrations (name) VALUES (${name})`.execute(db);
        log(`${name}: applied`);
        applied.push(name);
    }
    return applied;
}
