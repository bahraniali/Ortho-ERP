/**
 * Full restore of a clinic from an encrypted snapshot (decisions/0346): a server command only
 * (`ortho-clinic-cli backup:restore`), never a button, because it can replace live data (owner's go 2026-11-15).
 *
 * Two ways, the first the safe default:
 * - into a scratch database (`--into-database <name>`, like the restore drill, decisions/0028): the database is
 *   migrated to this version and the snapshot's rows are loaded exactly as stored, then compared with the snapshot;
 *   the live database is not touched;
 * - over the live clinic (`--replace --confirm`): a fresh full backup is taken first (refused if it reaches no
 *   place), then in ONE transaction every row of the clinic is deleted and the snapshot's rows inserted, compared with
 *   the snapshot, and committed only when they match; the audit trail is kept (its rows are only added back) and the
 *   backup system's own tables are not touched. Files the clinic's storage lost are put back afterwards.
 *
 * Rules it guarantees: only a full snapshot of the same clinic (a filtered one is refused: restoring it would delete
 * everything it left out); only the statements sql/clinic.sql may hold (SET of the session's three settings and
 * plain `INSERT INTO` the clinic's tables with literal values), checked one by one before anything runs; every file
 * is checked against its SHA-256. Never: run any other SQL from a snapshot, touch another clinic's rows, or print a
 * patient's data (reports carry counts and table names only).
 */
import { sql } from 'kysely';
import { config } from '../../config.js';
import { createDb, db, transaction, type Conn, type Db } from '../../db/index.js';
import { migrate } from '../../db/migrator.js';
import { audit } from '../audit/audit.js';
import { clinicTables, readable, type RawRow } from '../clinic/clinicData.js';
import { readStored, restoreStoredFile } from '../files/files.js';
import { sha256Of, type BackupKey } from './cipher.js';
import { FORMAT_VERSION, type LayoutFile } from './layout.js';
import { folderSource, keyForHeader, listSnapshots, openSnapshot, readHeader, type OpenedSnapshot, type SnapshotSource } from './reader.js';
import { runBackup } from './runs.js';
import { activeDestinations, clinicBackupKey, type ActiveDestination } from './settings.js';

/** Where the snapshot's rows go. */
export type RestoreTarget = { kind: 'database'; database: string } | { kind: 'replace'; destinations?: ActiveDestination[] };

/** What a restore did: counts only. */
export interface RestoreReport {
    snapshot: string;
    target: 'database' | 'replace';
    database: string;
    tables: number;
    rows: number;
    files: { checked: number; restored: number };
    /** The fresh full backup taken before a replace. */
    backupRunId: number | null;
    problems: string[];
}

/** The audit trail is never thrown away: a replace only adds the snapshot's audit rows back. */
const PRESERVED_TABLES = new Set(['audit_logs']);
/** The session settings sql/clinic.sql starts and ends with (layout.ts dataEntries). */
const ALLOWED_SET = /^SET (NAMES utf8mb4|time_zone = '\+00:00'|FOREIGN_KEY_CHECKS = [01])$/;

/**
 * The snapshots a `backup:restore` source names: `dest:<ref>` (one of the clinic's places, `core` or `d<id>`), or a
 * folder copied off a place. Errors (Persian): an unknown place, or a folder without a clinic's snapshots.
 */
export async function restoreSource(arg: string, clinicId: number): Promise<SnapshotSource> {
    if (!arg.startsWith('dest:')) return folderSource(arg);
    const ref = arg.slice('dest:'.length);
    const active = (await activeDestinations(clinicId)).find((d) => d.ref === ref);
    if (!active) throw new Error(`محل نگهداری «${ref}» برای این مطب نیست یا خاموش است.`);
    return active.open();
}

/** The key: given as text, else the snapshot's recovery copy, else the clinic's own key on this server. */
async function keyFor(source: SnapshotSource, clinicId: number, snapshot: string | undefined, keyText?: string): Promise<BackupKey> {
    const name = snapshot ?? (await listSnapshots(source)).at(-1);
    if (!name) throw new Error('هیچ پشتیبان کاملی اینجا نیست.');
    const header = await readHeader(source, name);
    if (keyText || header.recovery) return keyForHeader(header, keyText);
    const { key } = await clinicBackupKey(clinicId);
    if (key.id !== header.key_id) throw new Error('کلید پشتیبان لازم است (--key)؛ این نسخه نسخهٔ بازیابی ندارد.');
    return key;
}

/** Splits SQL text into statements at `;` outside quotes and comments; also gives each with its string literals emptied. */
export function splitStatements(text: string): Array<{ text: string; skeleton: string }> {
    const out: Array<{ text: string; skeleton: string }> = [];
    let start = 0;
    let skeleton = '';
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '-' && text[i + 1] === '-' && skeleton.trim() === '') {
            const end = text.indexOf('\n', i);
            i = end < 0 ? text.length : end;
            start = i + 1;
            continue;
        }
        if (c === "'") {
            let j = i + 1;
            for (; j < text.length; j++) {
                if (text[j] === '\\') j++;
                else if (text[j] === "'" && text[j + 1] === "'") j++;
                else if (text[j] === "'") break;
            }
            skeleton += "''";
            i = j;
            continue;
        }
        if (c === ';') {
            const stmt = text.slice(start, i).trim();
            if (stmt) out.push({ text: stmt, skeleton: skeleton.trim() });
            start = i + 1;
            skeleton = '';
            continue;
        }
        skeleton += c;
    }
    if (text.slice(start).trim()) out.push({ text: text.slice(start).trim(), skeleton: skeleton.trim() });
    return out;
}

/**
 * The snapshot's statements, each checked: one of the three SET lines, or `INSERT INTO` one of `tables` with only
 * literal values (numbers, NULL, quoted text, X'…' bytes). Errors (Persian) naming the first statement that is not.
 */
export function checkedStatements(text: string, tables: ReadonlySet<string>): Array<{ text: string; table: string | null }> {
    return splitStatements(text).map(({ text: stmt, skeleton }, n) => {
        if (ALLOWED_SET.test(stmt)) return { text: stmt, table: null };
        const m = /^INSERT INTO `([a-z0-9_]+)` \((?:`[a-z0-9_]+`(?:, )?)+\) VALUES\s/.exec(skeleton);
        const values = m ? skeleton.slice(m[0].length).replace(/X''/g, '').replace(/''/g, '').replace(/NULL/g, '') : '';
        if (!m || !tables.has(m[1]) || !/^[\s(),0-9.eE+-]*$/.test(values)) throw new Error(`دستور ${n + 1} پشتیبان چیزی جز درج ردیف‌های مطب است؛ بازگردانی انجام نشد.`);
        return { text: stmt, table: m[1] };
    });
}

/** Loads the statements on `conn` with foreign key checks off for that session only, restored however it ends. */
async function load(conn: Conn, statements: Array<{ text: string; table: string | null }>): Promise<void> {
    try {
        for (const s of statements) {
            // The audit trail keeps what was written since; its rows from the snapshot are the same rows by id.
            const text = s.table && PRESERVED_TABLES.has(s.table) ? s.text.replace(/^INSERT INTO/, 'INSERT IGNORE INTO') : s.text;
            await sql.raw(text).execute(conn);
        }
    } finally {
        await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(conn);
    }
}

/** A row as a canonical string over the snapshot's columns (a newer schema's extra columns are not compared). */
function canonical(row: RawRow, columns: string[]): string {
    return JSON.stringify(columns.map((c) => row[c] ?? null));
}

/**
 * Compares the clinic's rows on `conn` with the snapshot's data/<table>.json, table by table (as multisets, sealed
 * values opened on both sides). Result: the problems (table names and counts only) and how many rows matched.
 */
async function compareRows(conn: Conn, clinicId: number, opened: OpenedSnapshot): Promise<{ problems: string[]; rows: number; tables: number }> {
    const problems: string[] = [];
    let rows = 0;
    let tables = 0;
    for (const table of Object.keys(opened.manifest.tables)) {
        if (table === 'staff_users') continue;
        const expected = JSON.parse(Buffer.from(opened.entries[`data/${table}.json`] ?? new Uint8Array()).toString('utf8') || '[]') as RawRow[];
        const actual = (table === 'clinics' ? await sql<RawRow>`SELECT * FROM clinics WHERE id = ${clinicId}`.execute(conn) : await sql<RawRow>`SELECT * FROM ${sql.table(table)} WHERE clinic_id = ${clinicId}`.execute(conn)).rows.map(readable);
        const columns = expected[0] ? Object.keys(expected[0]) : [];
        const want = expected.map((r) => canonical(r, columns)).sort();
        const have = new Set(actual.map((r) => canonical(JSON.parse(JSON.stringify(r)) as RawRow, columns)));
        const missing = want.filter((r) => !have.has(r)).length;
        const extra = PRESERVED_TABLES.has(table) ? 0 : actual.length - want.length;
        if (missing || extra) problems.push(`${table}: ${missing} ردیف نیامد، ${Math.max(extra, 0)} ردیف اضافه است.`);
        rows += want.length - missing;
        tables++;
    }
    return { problems, rows, tables };
}

/** Where a file's row keeps its path now (the restored row), or null when the row is not there. */
async function pathOfRow(conn: Conn, f: LayoutFile): Promise<string | null> {
    const [table, column] = f.source.split('.');
    const r = await sql<{ p: string | null }>`SELECT ${sql.ref(column)} AS p FROM ${sql.table(table)} WHERE id = ${f.rowId}`.execute(conn);
    return r.rows[0]?.p ?? null;
}

/**
 * Checks each file of the snapshot (its bytes against its SHA-256), and with `putBack` puts a file the clinic's
 * storage lost or holds changed back where its row says (files.ts restoreStoredFile), updating the row's path when
 * it must change.
 */
async function restoreFiles(conn: Conn, clinicId: number, opened: OpenedSnapshot, putBack: boolean, problems: string[]): Promise<{ checked: number; restored: number }> {
    let checked = 0;
    let restored = 0;
    for (const f of opened.files.filter((x) => x.object)) {
        try {
            const plain = await opened.readFile(f);
            checked++;
            if (!putBack) continue;
            const stored = await pathOfRow(conn, f);
            if (!stored) continue;
            const current = await readStored(stored).catch(() => null);
            if (current && sha256Of(current) === f.sha256) continue;
            const [table, column] = f.source.split('.');
            const fresh = await restoreStoredFile(clinicId, stored, plain, f.mime ?? 'application/octet-stream');
            if (fresh !== stored) await sql`UPDATE ${sql.table(table)} SET ${sql.ref(column)} = ${fresh} WHERE id = ${f.rowId} AND clinic_id = ${clinicId}`.execute(conn);
            restored++;
        } catch (e) {
            problems.push(`${f.layoutPath}: ${e instanceof Error ? e.message : e}`);
        }
    }
    return { checked, restored };
}

/** Refuses what must never be restored: another clinic's snapshot, a filtered one, a newer format. */
function assertRestorable(opened: OpenedSnapshot, clinicId: number): void {
    if (opened.manifest.format_version > FORMAT_VERSION) throw new Error('این پشتیبان با نسخهٔ تازه‌تری از ارتو کلینیک ساخته شده است؛ اول برنامه را به‌روز کنید.');
    if (opened.header.kind !== 'full' || opened.manifest.kind !== 'full') throw new Error('این پشتیبان «موردی» است و فقط بخشی از اطلاعات را دارد؛ بازگردانی کامل مطب فقط از پشتیبان کامل ممکن است.');
    if (opened.manifest.clinic.id !== clinicId) throw new Error(`این پشتیبان مال مطب ${opened.manifest.clinic.id} است، نه ${clinicId}.`);
}

/**
 * Restores a clinic's full snapshot from `source` into `target` (the module's two ways). Input: the clinic, the
 * snapshot (default the newest finished one), the key text (default the recovery copy or the clinic's key here).
 * Result: the report; `problems` empty means rows and files match the snapshot. Errors (Persian): a refused snapshot
 * (see assertRestorable), a statement that is not a plain insert, a wrong key or changed bytes, a scratch database
 * that is the live one or already holds the clinic, a fresh backup that reached no place, rows that do not match
 * after a replace (the transaction is rolled back). Side effects: replace: a backup run, the clinic's rows, put-back
 * files and audit `backup.restored`; database: the scratch database and audit `backup.restored`.
 */
export async function restoreClinic(source: SnapshotSource, clinicId: number, target: RestoreTarget, opts: { snapshot?: string; keyText?: string } = {}): Promise<RestoreReport> {
    const key = await keyFor(source, clinicId, opts.snapshot, opts.keyText);
    const opened = await openSnapshot(source, { snapshot: opts.snapshot, key });
    assertRestorable(opened, clinicId);
    const tables = new Set([...(await clinicTables()), 'clinics']);
    const statements = checkedStatements(Buffer.from(opened.entries['sql/clinic.sql'] ?? new Uint8Array()).toString('utf8'), tables);
    return target.kind === 'database' ? intoDatabase(opened, clinicId, statements, target.database) : replaceLive(opened, clinicId, statements, target.destinations);
}

async function intoDatabase(opened: OpenedSnapshot, clinicId: number, statements: Array<{ text: string; table: string | null }>, database: string): Promise<RestoreReport> {
    if (!/^[A-Za-z0-9_]{1,64}$/.test(database) || database === config.db.database) throw new Error('نام پایگاه دادهٔ آزمایشی درست نیست یا همان پایگاه دادهٔ اصلی است.');
    const { db: scratch } = createDb({ database });
    try {
        await migrate(scratch);
        const exists = await sql<{ n: number }>`SELECT COUNT(*) AS n FROM clinics WHERE id = ${clinicId}`.execute(scratch);
        if (Number(exists.rows[0].n) > 0) throw new Error(`پایگاه دادهٔ «${database}» همین مطب را دارد؛ یک پایگاه دادهٔ خالی بدهید.`);
        const compared = await transaction(async (tx) => {
            await load(tx, statements);
            return compareRows(tx, clinicId, opened);
        }, scratch as Db);
        const problems = [...compared.problems];
        const files = await restoreFiles(scratch, clinicId, opened, false, problems);
        await audit('backup.restored', { type: 'clinic', id: clinicId }, { snapshot: opened.header.snapshot, into_database: database, rows: compared.rows, files_checked: files.checked, problems: problems.length });
        return { snapshot: opened.header.snapshot, target: 'database', database, tables: compared.tables, rows: compared.rows, files, backupRunId: null, problems };
    } finally {
        await scratch.destroy();
    }
}

async function replaceLive(opened: OpenedSnapshot, clinicId: number, statements: Array<{ text: string; table: string | null }>, destinations?: ActiveDestination[]): Promise<RestoreReport> {
    // A replace must be undoable: the clinic's data as it is now goes to its places first.
    const before = await runBackup(clinicId, { trigger: 'manual', destinations });
    if (before.status === 'failed') throw new Error(`پشتیبان تازه پیش از بازگردانی گرفته نشد (${before.error ?? 'خطای ناشناخته'})؛ چیزی تغییر نکرد.`);
    const compared = await transaction(async (tx) => {
        await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(tx);
        try {
            for (const table of await clinicTables()) if (!PRESERVED_TABLES.has(table)) await sql`DELETE FROM ${sql.table(table)} WHERE clinic_id = ${clinicId}`.execute(tx);
            await sql`DELETE FROM clinics WHERE id = ${clinicId}`.execute(tx);
        } finally {
            await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(tx);
        }
        await load(tx, statements);
        const r = await compareRows(tx, clinicId, opened);
        // Rows that do not match the snapshot roll everything back: the clinic stays as it was.
        if (r.problems.length) throw new Error(`ردیف‌های بازگردانده با پشتیبان نمی‌خواند؛ هیچ چیز تغییر نکرد. ${r.problems.join(' ')}`);
        return r;
    });
    const problems: string[] = [];
    const files = await restoreFiles(db(), clinicId, opened, true, problems);
    await audit('backup.restored', { type: 'clinic', id: clinicId }, { snapshot: opened.header.snapshot, backup_run: before.runId, rows: compared.rows, files_restored: files.restored, problems: problems.length });
    return { snapshot: opened.header.snapshot, target: 'replace', database: config.db.database, tables: compared.tables, rows: compared.rows, files, backupRunId: before.runId, problems };
}
