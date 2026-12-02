/**
 * The test databases: one migrated template per run, one database per vitest worker, and the per-file reset that
 * gives a test the exact state a fresh migrate would (decisions/0310, owner's go 2026-11-10).
 *
 * Why: every file used to drop every table and replay all migrations (about 2 s a file, 235 files), one file at a
 * time because the files shared one database. Now the run migrates once, into `<prefix>_tpl`; each worker copies
 * the template's schema into its own `<prefix>_w<n>` once, and a reset only empties the tables a test wrote to and
 * copies back the template's own rows (the migration list), in about 0.1 s.
 *
 * Rules it guarantees:
 * - after `resetWorkerDatabase` the worker's database is the state of a fresh migrate: the same tables, the same
 *   `SHOW CREATE TABLE` (auto-increment counters included) and the same rows; only `app_migrations.ran_at` keeps
 *   the template's time, which nothing reads (freshState.test.ts proves the rest);
 * - a table is emptied with TRUNCATE, not DELETE, so its counter and its statistics start over as on a new table;
 * - the template is rebuilt whenever a migration file or the migrator changes (a fingerprint of their bytes), and
 *   a worker's schema whenever the template's fingerprint differs from the one it was copied from.
 *
 * It must never touch a database outside the run's prefix, and never run outside tests.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection, type Connection } from 'mysql2/promise';
import { createDb, db, sql } from '../src/db/index.js';
import { migrate, migrationEntries } from '../src/db/migrator.js';
import { templateDatabaseName, testDatabaseCredentials, workerDatabaseName } from './testEnv.js';

/** The template's own bookkeeping, never copied: which fingerprint the template and each worker were built from. */
const STATE_TABLE = 'test_template_state';

/** The character set production's installer gives the database (deploy/install-clinic.sh). */
const CHARSET = 'CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci';

const MIGRATOR_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/db/migrator.ts');

/** A table of the template: its auto-increment counter (null without one) and whether a migration left rows in it. */
interface TemplateTable {
    name: string;
    autoIncrement: number | null;
    seeded: boolean;
}

/**
 * The bytes the migrated schema depends on: every migration's name and text and the migrator that splits and
 * runs them. Any change rebuilds the template.
 */
export function migrationsFingerprint(): string {
    const hash = createHash('sha256').update(fs.readFileSync(MIGRATOR_FILE));
    for (const m of migrationEntries()) hash.update(m.name).update('\0').update(fs.readFileSync(m.path));
    return hash.digest('hex');
}

async function serverConnection(): Promise<Connection> {
    const { user, password } = testDatabaseCredentials();
    return createConnection({ host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306), user, password, multipleStatements: false });
}

async function storedFingerprint(conn: Connection, name: string): Promise<string | undefined> {
    const tpl = templateDatabaseName();
    const [exists] = await conn.query('SELECT 1 FROM information_schema.tables WHERE table_schema = ? AND table_name = ?', [tpl, STATE_TABLE]);
    if ((exists as unknown[]).length === 0) return undefined;
    const [rows] = await conn.query(`SELECT fingerprint FROM \`${tpl}\`.\`${STATE_TABLE}\` WHERE name = ?`, [name]);
    return (rows as Array<{ fingerprint: string }>)[0]?.fingerprint;
}

async function recordFingerprint(conn: Connection, name: string, fingerprint: string): Promise<void> {
    await conn.query(`REPLACE INTO \`${templateDatabaseName()}\`.\`${STATE_TABLE}\` (name, fingerprint) VALUES (?, ?)`, [name, fingerprint]);
}

/**
 * Make sure the run's template is migrated from the current migrations; called once per run by globalSetup.ts,
 * before any worker starts. Side effect: drops and rebuilds `<prefix>_tpl` when the fingerprint changed.
 */
export async function ensureTemplateDatabase(): Promise<void> {
    const tpl = templateDatabaseName();
    const fingerprint = migrationsFingerprint();
    const conn = await serverConnection();
    try {
        if ((await storedFingerprint(conn, 'template')) === fingerprint) return;
        await conn.query(`DROP DATABASE IF EXISTS \`${tpl}\``);
        await conn.query(`CREATE DATABASE \`${tpl}\` ${CHARSET}`);
        const { db: tplDb } = createDb({ database: tpl, ...testDatabaseCredentials() });
        try {
            await migrate(tplDb);
        } finally {
            await tplDb.destroy();
        }
        await conn.query(`CREATE TABLE \`${tpl}\`.\`${STATE_TABLE}\` (name VARCHAR(64) NOT NULL PRIMARY KEY, fingerprint CHAR(64) NOT NULL)`);
        await recordFingerprint(conn, 'template', fingerprint);
    } finally {
        await conn.end();
    }
}

/**
 * Copy the template's schema into this worker's database unless it already holds the current one. Runs over its
 * own connection, before the app's pool is used, so no pooled connection sits in a database being rebuilt.
 * Two files of one worker never run at once, so no lock is needed.
 */
async function ensureWorkerSchema(force = false): Promise<void> {
    const tpl = templateDatabaseName();
    const worker = workerDatabaseName();
    const conn = await serverConnection();
    try {
        const fingerprint = await storedFingerprint(conn, 'template');
        if (!fingerprint) throw new Error(`test template ${tpl} is missing: run the tests through vitest (globalSetup.ts builds it)`);
        await conn.query(`CREATE DATABASE IF NOT EXISTS \`${worker}\` ${CHARSET}`);
        if (!force && (await storedFingerprint(conn, worker)) === fingerprint) return;
        await conn.query(`USE \`${worker}\``);
        await conn.query('SET FOREIGN_KEY_CHECKS = 0');
        const [old] = await conn.query('SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ?', [worker]);
        for (const { t } of old as Array<{ t: string }>) await conn.query(`DROP TABLE \`${t}\``);
        const [tables] = await conn.query('SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_name <> ?', [tpl, STATE_TABLE]);
        for (const { t } of tables as Array<{ t: string }>) {
            const [shown] = await conn.query(`SHOW CREATE TABLE \`${tpl}\`.\`${t}\``);
            // Unqualified, so the table and its foreign keys land in the worker's database (the USE above).
            await conn.query((shown as Array<{ 'Create Table': string }>)[0]['Create Table']);
        }
        await conn.query('SET FOREIGN_KEY_CHECKS = 1');
        await recordFingerprint(conn, worker, fingerprint);
    } finally {
        await conn.end();
    }
}

/** A query that names every table holding at least one row, in one round trip. */
function nonEmptyTablesQuery(schema: string, tables: string[]): string {
    return tables.map((t) => `(SELECT '${t}' AS t FROM \`${schema}\`.\`${t}\` LIMIT 1)`).join(' UNION ALL ');
}

let templateTables: TemplateTable[] | undefined;

/** The template's tables, read once per process: it never changes during a run. */
async function loadTemplateTables(): Promise<TemplateTable[]> {
    if (templateTables) return templateTables;
    const tpl = templateDatabaseName();
    const counters = await sql<{ t: string; ai: number | null }>`SELECT table_name AS t, auto_increment AS ai FROM information_schema.tables WHERE table_schema = ${tpl} AND table_name <> ${STATE_TABLE} ORDER BY table_name`.execute(db());
    const names = counters.rows.map((r) => r.t);
    const seeded = new Set((await sql.raw<{ t: string }>(nonEmptyTablesQuery(tpl, names)).execute(db())).rows.map((r) => r.t));
    templateTables = counters.rows.map((r) => ({ name: r.t, autoIncrement: r.ai === null ? null : Number(r.ai), seeded: seeded.has(r.t) }));
    return templateTables;
}

/**
 * The tables a test may have changed: every table with rows or with a counter that moved, and every table the
 * template seeds (an UPDATE of a seeded row leaves no other trace).
 */
async function changedTables(tables: TemplateTable[]): Promise<TemplateTable[]> {
    const worker = workerDatabaseName();
    const counters = await sql<{ t: string; ai: number | null }>`SELECT table_name AS t, auto_increment AS ai FROM information_schema.tables WHERE table_schema = ${worker}`.execute(db());
    const counterOf = new Map(counters.rows.map((r) => [r.t, r.ai === null ? null : Number(r.ai)]));
    const withRows = new Set((await sql.raw<{ t: string }>(nonEmptyTablesQuery(worker, tables.map((t) => t.name))).execute(db())).rows.map((r) => r.t));
    return tables.filter((t) => t.seeded || withRows.has(t.name) || counterOf.get(t.name) !== t.autoIncrement);
}

/** Drops this worker's tables the template does not have. Side effect: DROP TABLE. */
async function dropTablesOutside(tables: TemplateTable[]): Promise<void> {
    const known = new Set(tables.map((t) => t.name));
    const r = await sql<{ t: string }>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ${workerDatabaseName()} AND table_type = 'BASE TABLE'`.execute(db());
    const extra = r.rows.map((x) => x.t).filter((t) => !known.has(t) && t !== STATE_TABLE);
    if (!extra.length) return;
    await db()
        .connection()
        .execute(async (conn) => {
            await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(conn);
            try {
                for (const t of extra) await sql`DROP TABLE IF EXISTS ${sql.table(t)}`.execute(conn);
            } finally {
                await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(conn);
            }
        });
}

/** Whether a template table is missing from this worker's database. */
async function missesTemplateTables(tables: TemplateTable[]): Promise<boolean> {
    const present = await sql<{ n: number }>`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ${workerDatabaseName()} AND table_name IN (${sql.join(tables.map((t) => t.name))})`.execute(db());
    return Number(present.rows[0].n) < tables.length;
}

/**
 * Bring this worker's database to the state of a fresh migrate. Inputs: none (the worker's database comes from
 * VITEST_POOL_ID through DB_DATABASE). Side effects: may create the worker's database and copy the template's
 * schema into it on the first call of a process; empties and reseeds tables. Throws when the template is missing.
 */
export async function resetWorkerDatabase(): Promise<void> {
    if (!templateTables) await ensureWorkerSchema();
    const tpl = templateDatabaseName();
    // A test that drops one of the app's tables (the desktop edition's sync status test does) leaves the schema
    // short; copy it again rather than fail every later file of this worker. A scratch table a test made and left
    // (`zz_*` of the sync tests) would be planned by the next file's handover and schema checks: drop it.
    const template = await loadTemplateTables();
    if (await missesTemplateTables(template)) await ensureWorkerSchema(true);
    await dropTablesOutside(template);
    const changed = await changedTables(await loadTemplateTables());
    await db()
        .connection()
        .execute(async (conn) => {
            await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(conn);
            try {
                for (const t of changed) {
                    await sql`TRUNCATE TABLE ${sql.table(t.name)}`.execute(conn);
                    if (t.seeded) await sql`INSERT INTO ${sql.table(t.name)} SELECT * FROM ${sql.table(`${tpl}.${t.name}`)}`.execute(conn);
                    if (t.autoIncrement !== null && t.autoIncrement > 1) await sql.raw(`ALTER TABLE \`${t.name}\` AUTO_INCREMENT = ${t.autoIncrement}`).execute(conn);
                }
            } finally {
                await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(conn);
            }
        });
}

/**
 * Create a side database beside this worker's (a desktop test's `<worker>_mirror` or `_restore`) when it is missing:
 * each vitest worker has its own, so none can be made by hand beforehand. Side effect: CREATE DATABASE.
 */
export async function ensureDatabase(name: string): Promise<void> {
    await sql.raw(`CREATE DATABASE IF NOT EXISTS \`${name}\` ${CHARSET}`).execute(db());
}
