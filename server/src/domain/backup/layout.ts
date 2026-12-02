/**
 * The portable layout of a clinic's data (decisions/0342, docs/backup-format.md), shared by the manager's download
 * (domain/clinic/export.ts), the encrypted snapshots (snapshot.ts) and `backup:decrypt` (decrypt.ts):
 *
 *   manifest.json               what this is: format, clinic, time, kind and filters, rows per table, hashes
 *   data/<table>.json | .csv    the clinic's rows, sealed fields opened (CSV in UTF-8 with a BOM, so Excel reads Persian)
 *   sql/clinic.sql              the rows exactly as stored, as MariaDB INSERTs (sealed fields still sealed)
 *   files.csv                   every stored file: what it belongs to, its SHA-256 and where it is in files/
 *   files/<file no>/<doc>.<ext> patients' files by their file number (`p<id>` before one is given), original format
 *   files/other/<table>/<id>.<ext>  the clinic's other files (invoices, contracts, tasks, «دانشنامه»)
 *
 * Rules it guarantees: one clinic only (the caller's rows); `*_hash` columns stay out of JSON and CSV. Never: read
 * the database or storage itself (callers hand it rows and bytes).
 */
import { config } from '../../config.js';
import { extensionOf } from '../files/files.js';
import { readable, type RawRow, type StoredFileRef } from '../clinic/clinicData.js';
import { sha256Of } from './cipher.js';

/** The name every reader checks first. */
export const FORMAT = 'ortho-clinic-backup';
/** Bumped only when a reader of version 1 could misread a newer snapshot. */
export const FORMAT_VERSION = 1;

/** One file of the layout. */
export interface LayoutEntry {
    name: string;
    bytes: Uint8Array;
}

/** A table of the snapshot: its name and rows as stored. */
export interface TableRows {
    table: string;
    rows: RawRow[];
}

/** A stored file as listed in files.csv: its reference, where it sits in the layout, and its plain hash. */
export interface LayoutFile extends StoredFileRef {
    /** Path inside the layout (`files/…`). */
    layoutPath: string;
    /** SHA-256 of the plain bytes; empty when the file could not be read. */
    sha256: string;
    size: number;
    /** The encrypted object's name at a destination; empty in a download. */
    object: string;
    /** Why it is not in the snapshot, or empty. */
    missing: string;
}

/** What the snapshot holds and how it is made; the part of manifest.json every form shares. */
export interface Manifest {
    format: typeof FORMAT;
    format_version: number;
    app: 'ortho-clinic';
    app_version: string;
    snapshot: string;
    created_at: string;
    kind: 'full' | 'filtered';
    /** What a filtered snapshot kept (phase 5), null for a full one. */
    filters: Record<string, unknown> | null;
    clinic: { id: number; name: string };
    tables: Record<string, number>;
    /** Every entry of the data part (data/, sql/, files.csv), with its SHA-256 and size. */
    entries: Record<string, { sha256: string; bytes: number }>;
    files: { count: number; bytes: number; missing: number };
    /** The encrypted form only: the data part's container and the key that opens it; null in a plain layout. */
    encryption: null | { algorithm: 'AES-256-GCM'; container: 'OCB1'; key_id: string; object_name: 'HMAC-SHA256(key, "object:" + sha256)'; data_part: { sha256: string; bytes: number } };
}

const BOM = '﻿';
const SQL_BATCH = 100;

/** Rows as a JSON array, one row per line (smaller than pretty JSON, still easy to read and diff). */
export function toJsonText(rows: RawRow[]): string {
    return rows.length ? `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n` : '[]\n';
}

/** One CSV cell (RFC 4180): objects as JSON, null as empty. */
function csvCell(v: unknown): string {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows as CSV with a UTF-8 BOM; the columns are the union of the rows' keys in first-seen order. */
export function toCsvText(rows: RawRow[], columns?: string[]): string {
    const cols = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const lines = [cols.map(csvCell).join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))];
    return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** One value as a MariaDB literal. Dates are UTC (the app stores UTC wall-clock times). */
function sqlLiteral(v: unknown): string {
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'number' || typeof v === 'bigint') return String(v);
    if (typeof v === 'boolean') return v ? '1' : '0';
    if (v instanceof Date) return `'${v.toISOString().replace('T', ' ').replace('Z', '')}'`;
    if (Buffer.isBuffer(v)) return `X'${v.toString('hex')}'`;
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\0/g, '\\0')}'`;
}

/** A table's rows as INSERT statements, a hundred rows each. */
export function toSqlInserts(table: string, rows: RawRow[]): string {
    if (!rows.length) return '';
    const cols = Object.keys(rows[0]);
    const head = `INSERT INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES\n`;
    const out: string[] = [];
    for (let i = 0; i < rows.length; i += SQL_BATCH) {
        out.push(head + rows.slice(i, i + SQL_BATCH).map((r) => `(${cols.map((c) => sqlLiteral(r[c])).join(', ')})`).join(',\n') + ';\n');
    }
    return out.join('');
}

/** Where a stored file sits in the layout; the extension from `mime` (the bytes' sniffed type) or the row's type. */
export function layoutPathOf(f: StoredFileRef, mime: string | null): string {
    const ext = extensionOf(mime ?? f.mime);
    if (f.table === 'documents') return `files/${f.fileNo ?? `p${f.patientId}`}/${f.rowId}${f.suffix}.${ext}`;
    return `files/other/${f.table}/${f.rowId}${f.suffix}.${ext}`;
}

/** The files.csv columns, in order (docs/backup-format.md). */
export const FILES_CSV_COLUMNS = ['document_id', 'patient_id', 'file_no', 'kind', 'name', 'mime', 'size', 'sha256', 'object', 'path', 'source', 'missing'] as const;

/** files.csv: one line per stored file. */
export function filesCsv(files: LayoutFile[]): string {
    return toCsvText(
        files.map((f) => ({ document_id: f.rowId, patient_id: f.patientId, file_no: f.fileNo, kind: f.kind, name: f.name, mime: f.mime, size: f.size, sha256: f.sha256, object: f.object, path: f.layoutPath, source: f.source, missing: f.missing })),
        [...FILES_CSV_COLUMNS],
    );
}

/** What dataEntries needs to describe the snapshot. */
export interface DataInput {
    clinic: RawRow;
    staff: RawRow[];
    tables: TableRows[];
    files: LayoutFile[];
}

/**
 * The data part: data/<table>.json and .csv for every table (the clinic's own row as data/clinics, its staff as
 * data/staff_users), sql/clinic.sql and files.csv. Returns the entries and the rows per table for the manifest.
 */
export function dataEntries(input: DataInput): { entries: LayoutEntry[]; tables: Record<string, number> } {
    const text = (name: string, s: string): LayoutEntry => ({ name, bytes: Buffer.from(s, 'utf8') });
    const all: TableRows[] = [{ table: 'clinics', rows: [input.clinic] }, ...input.tables];
    const entries: LayoutEntry[] = [];
    const tables: Record<string, number> = {};
    for (const t of [...all, { table: 'staff_users', rows: input.staff }]) {
        const rows = t.rows.map(readable);
        entries.push(text(`data/${t.table}.json`, toJsonText(rows)), text(`data/${t.table}.csv`, toCsvText(rows)));
        tables[t.table] = t.rows.length;
    }
    const sqlHead = '-- Ortho Clinic backup: the clinic\'s rows as stored. Sealed values need the server\'s APP_KEY; data/*.json has them opened.\nSET NAMES utf8mb4;\nSET time_zone = \'+00:00\';\nSET FOREIGN_KEY_CHECKS = 0;\n';
    entries.push(text('sql/clinic.sql', sqlHead + all.map((t) => toSqlInserts(t.table, t.rows)).join('') + 'SET FOREIGN_KEY_CHECKS = 1;\n'));
    entries.push(text('files.csv', filesCsv(input.files)));
    return { entries, tables };
}

/** The manifest of a plain or encrypted snapshot (`encryption` null for plain). */
export function manifestOf(args: {
    snapshot: string;
    createdAt: Date;
    kind: 'full' | 'filtered';
    filters: Record<string, unknown> | null;
    clinic: RawRow;
    tables: Record<string, number>;
    entries: LayoutEntry[];
    files: LayoutFile[];
    encryption: Manifest['encryption'];
}): Manifest {
    const present = args.files.filter((f) => !f.missing);
    return {
        format: FORMAT,
        format_version: FORMAT_VERSION,
        app: 'ortho-clinic',
        app_version: config.version,
        snapshot: args.snapshot,
        created_at: args.createdAt.toISOString(),
        kind: args.kind,
        filters: args.filters,
        clinic: { id: Number(args.clinic.id), name: String(args.clinic.name ?? '') },
        tables: args.tables,
        entries: Object.fromEntries(args.entries.map((e) => [e.name, { sha256: sha256Of(e.bytes), bytes: e.bytes.length }])),
        files: { count: present.length, bytes: present.reduce((n, f) => n + f.size, 0), missing: args.files.length - present.length },
        encryption: args.encryption,
    };
}

/** Where snapshots live at a destination. */
export const SNAPSHOTS_PREFIX = 'snapshots/';
/** Keys of a snapshot's parts at a destination (docs/backup-format.md). */
export const snapshotKeys = (name: string) => ({ data: `${SNAPSHOTS_PREFIX}${name}/data.ocb`, manifest: `${SNAPSHOTS_PREFIX}${name}/manifest.ocb`, header: `${SNAPSHOTS_PREFIX}${name}/header.json` });
/** Key of a file object at a destination. */
export const objectKey = (objectId: string) => `objects/${objectId}.ocb`;

/** A snapshot's name from its time: `20261115T020000Z` (sortable, and safe in every destination's keys). */
export const snapshotName = (at: Date) => at.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
