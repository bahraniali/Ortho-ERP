/**
 * Restoring a desktop backup (decisions/0369): `cli desktop-backup:restore <dump> [--dry-run] [--yes]`, and
 * the Windows updater's rollback (contract §13.3). The dry run reads the whole dump and reports what
 * a restore would do; the restore replaces every table of the database with the dump's.
 *
 * Guarantees: a dump that is not whole (no mysqldump trailer, or a broken gzip) is refused before
 * anything is dropped; the drop and the load go to the mysql client as one stream, so tables that
 * are not in the dump (from a newer migration) are gone too and the database matches the dump
 * exactly. Never: print anything from the records, or touch the sealed files (the backup's storage copy is only
 * ever added to; a restore needs no files back unless the disk was lost, see
 * docs/operations/desktop-backup.md).
 */
import fs from 'node:fs';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { config } from '../../../config.js';
import { db, sql } from '../../../db/index.js';
import { ValidationError } from '../../../lib/errors.js';
import { audit } from '../../audit/audit.js';
import { loadDump } from './mariadb.js';

/** What a dry run found in a dump. */
export interface DumpReport {
    file: string;
    bytes: number;
    /** mysqldump wrote its closing line, so the dump is whole. */
    complete: boolean;
    tables: number;
    /** The newest migration the dump's `app_migrations` holds, null when it has none. */
    lastMigration: string | null;
    /** The database the restore would replace, and how many tables it has now. */
    target: { database: string; tables: number };
}

/**
 * Read the dump to its end without changing anything. Errors: the file does not exist or is not
 * gzip (ValidationError on `dump`).
 */
export async function inspectDump(file: string, database = config.db.database): Promise<DumpReport> {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new ValidationError({ dump: 'فایل پشتیبان پیدا نشد.' });
    let tables = 0;
    let complete = false;
    let lastMigration: string | null = null;
    try {
        const lines = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
        // MariaDB 11's mysqldump writes an INSERT's rows one per line, older ones on the INSERT's line.
        let inMigrations = false;
        for await (const line of lines) {
            if (line.startsWith('INSERT INTO `app_migrations`')) inMigrations = true;
            if (inMigrations) {
                lastMigration = newestMigration(line, lastMigration);
                inMigrations = !line.endsWith(';');
            } else if (line.startsWith('CREATE TABLE ')) tables++;
            else if (line.startsWith('-- Dump completed')) complete = true;
        }
    } catch {
        throw new ValidationError({ dump: 'فایل پشتیبان خراب است یا فشرده (gzip) نیست.' });
    }
    return { file, bytes: fs.statSync(file).size, complete, tables, lastMigration, target: { database, tables: (await tablesOf(database)).length } };
}

/**
 * Replace every table of `database` with the dump's. The server must be stopped first (the Windows
 * updater stops it; the CLI asks the operator to). Errors: ValidationError on `dump` when the file
 * is missing, broken or not whole; the mysql client's error when a statement fails (the database may
 * then be half restored: run the restore again). Side effect: audit `backup.restored` in the
 * restored database.
 */
export async function restoreDump(file: string, database = config.db.database): Promise<DumpReport> {
    const report = await inspectDump(file, database);
    if (!report.complete) throw new ValidationError({ dump: 'فایل پشتیبان کامل نیست؛ بازگردانی انجام نشد.' });
    await loadDump(file, dropEverything(await tablesOf(database)), database);
    if (database === config.db.database) await audit('backup.restored', null, { file, tables: report.tables, last_migration: report.lastMigration });
    return report;
}

/** The statements that empty the database before the load: tables and views alike, foreign keys off. */
function dropEverything(objects: Array<{ name: string; view: boolean }>): string {
    const quote = (n: string) => `\`${n.replaceAll('`', '``')}\``;
    const views = objects.filter((o) => o.view).map((o) => quote(o.name));
    const tables = objects.filter((o) => !o.view).map((o) => quote(o.name));
    return ['SET FOREIGN_KEY_CHECKS=0;', views.length ? `DROP VIEW IF EXISTS ${views.join(', ')};` : '', tables.length ? `DROP TABLE IF EXISTS ${tables.join(', ')};` : '', ''].join('\n');
}

async function tablesOf(database: string): Promise<Array<{ name: string; view: boolean }>> {
    const r = await sql<{ name: string; type: string }>`SELECT table_name AS name, table_type AS type FROM information_schema.tables WHERE table_schema = ${database}`.execute(db());
    return r.rows.map((x) => ({ name: x.name, view: x.type === 'VIEW' }));
}

/** The largest migration name among the rows of `app_migrations` on one line of the dump. */
function newestMigration(line: string, current: string | null): string | null {
    let newest = current;
    for (const m of line.matchAll(/\('(\d{4}_[A-Za-z0-9_]+)'/g)) if (!newest || m[1] > newest) newest = m[1];
    return newest;
}
