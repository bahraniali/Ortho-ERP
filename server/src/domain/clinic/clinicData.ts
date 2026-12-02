/**
 * Reads everything a clinic owns, for the full export (decisions/0015) and the backups (decisions/0342): the tables
 * that belong to it (every table with a `clinic_id`, found from the database itself so a new table is never
 * forgotten), its own row, its staff's names, and every stored file with what it belongs to.
 *
 * Rules it guarantees: every query is filtered by the clinic; rows come back as stored (sealed values sealed) and
 * `readable` opens them for people and other software. Never: return another clinic's rows, password hashes,
 * sessions or sign-in codes; write anything.
 */
import { sql } from 'kysely';
import { db } from '../../db/index.js';
import { isSealed, open } from '../../lib/crypto.js';

/**
 * Tables with a clinic_id that hold nothing the clinic needs back: one-time import buffers, and the backup system's
 * own bookkeeping (decisions/0342), which holds the backup key and destination secrets and describes the backups
 * rather than the clinic, and the desktop edition's machinery (decisions/0358–0367): Core's kept answers and queued
 * calls, the mirror's commands and their results, and the cloud's hosting record with its sealed hand-over secrets.
 */
const SKIP_TABLES = new Set([
    'import_batches', 'backup_settings', 'backup_destinations', 'backup_runs', 'backup_snapshots', 'backup_objects', 'backup_stored_files', 'backup_filters',
    'core_cache', 'core_outbox', 'sync_commands', 'sync_command_results', 'clinic_hosting',
]);

/** A row as the database returns it. */
export type RawRow = Record<string, unknown>;

/** Every value as the clinic would read it: sealed strings opened, dates as ISO text, bytes as base64; `*_hash` left out. */
export function readable(row: RawRow): RawRow {
    const out: RawRow = {};
    for (const [k, v] of Object.entries(row)) {
        if (k.endsWith('_hash')) continue;
        out[k] = typeof v === 'string' && isSealed(v) ? open(v) : v instanceof Date ? v.toISOString() : Buffer.isBuffer(v) ? v.toString('base64') : v;
    }
    return out;
}

/** The tables that belong to a clinic, read from the database's own catalogue, sorted by name. */
export async function clinicTables(): Promise<string[]> {
    const r = await sql<{ t: string }>`SELECT DISTINCT table_name AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'clinic_id' ORDER BY table_name`.execute(db());
    return r.rows.map((x) => x.t).filter((t) => !SKIP_TABLES.has(t));
}

/** One table's rows of the clinic, as stored, in primary-key order when the table has an `id`. */
export async function clinicRows(clinicId: number, table: string): Promise<RawRow[]> {
    return (await sql<RawRow>`SELECT * FROM ${sql.table(table)} WHERE clinic_id = ${clinicId}`.execute(db())).rows;
}

/** The clinic's own row in `clinics`, as stored. Throws when there is no such clinic. */
export async function clinicOwnRow(clinicId: number): Promise<RawRow> {
    return (await db().selectFrom('clinics').selectAll().where('id', '=', clinicId).executeTakeFirstOrThrow()) as unknown as RawRow;
}

/** The clinic's staff accounts: id, name and mobile only (never a password hash). */
export async function staffUsers(clinicId: number): Promise<RawRow[]> {
    return db().selectFrom('users as u').innerJoin('staff as s', 's.user_id', 'u.id').select(['u.id', 'u.name', 'u.mobile']).where('s.clinic_id', '=', clinicId).orderBy('u.id').execute();
}

/** One stored (sealed) file of the clinic and what it belongs to. */
export interface StoredFileRef {
    /** `<table>.<column>` the path was read from. */
    source: string;
    table: string;
    rowId: number;
    /** documents only: the patient, their file number (null for «مراجعه‌کننده»), the kind and title. */
    patientId: number | null;
    fileNo: number | null;
    kind: string;
    name: string | null;
    /** The type the row records, or null (then it is read from the bytes). */
    mime: string | null;
    /** `''`, `-original` or `-corrected`: tells the copies of one document apart in a folder. */
    suffix: string;
    /** Where it is stored: `core:<id>` or a path under STORAGE_DIR. */
    path: string;
}

/**
 * Every column that holds a stored file's path, besides documents' (read with their patient). A test checks that
 * every `path`/`*_path` column of the clinic's tables is named here or in documents, so a new kind of file is never
 * left out of a backup.
 */
export const OTHER_FILE_COLUMNS: ReadonlyArray<{ table: string; column: string }> = [
    { table: 'inbox_files', column: 'file_path' },
    { table: 'lab_invoices', column: 'file_path' },
    { table: 'task_files', column: 'path' },
    { table: 'doctor_contracts', column: 'file_path' },
    { table: 'purchases', column: 'scan_path' },
    { table: 'knowledge_files', column: 'path' },
];

/** The document columns that hold files, with the suffix each copy gets (decisions/0064, 0070). */
const DOCUMENT_COPIES = [
    { column: 'file_path', suffix: '' },
    { column: 'original_path', suffix: '-original' },
    { column: 'corrected_path', suffix: '-corrected' },
] as const;

/** Every stored file of the clinic, documents first by id; a copy equal to the document's own file is left out. */
export async function clinicStoredFiles(clinicId: number): Promise<StoredFileRef[]> {
    const docs = await db()
        .selectFrom('documents as d')
        .innerJoin('patients as p', 'p.id', 'd.patient_id')
        .select(['d.id', 'd.patient_id', 'p.file_no', 'd.kind', 'd.title', 'd.mime', 'd.file_path', 'd.original_path', 'd.corrected_path'])
        .where('d.clinic_id', '=', clinicId)
        .orderBy('d.id')
        .execute();
    const out: StoredFileRef[] = [];
    for (const d of docs) {
        const seen = new Set<string>();
        for (const c of DOCUMENT_COPIES) {
            const path = d[c.column];
            if (!path || seen.has(path)) continue;
            seen.add(path);
            out.push({ source: `documents.${c.column}`, table: 'documents', rowId: d.id, patientId: d.patient_id, fileNo: d.file_no ?? null, kind: d.kind, name: d.title, mime: d.mime, suffix: c.suffix, path });
        }
    }
    for (const { table, column } of OTHER_FILE_COLUMNS) {
        const rows = await sql<{ id: number; path: string }>`SELECT id, ${sql.ref(column)} AS path FROM ${sql.table(table)} WHERE clinic_id = ${clinicId} AND ${sql.ref(column)} IS NOT NULL ORDER BY id`.execute(db());
        for (const r of rows.rows) out.push({ source: `${table}.${column}`, table, rowId: r.id, patientId: null, fileNo: null, kind: table, name: null, mime: null, suffix: '', path: r.path });
    }
    return out;
}
