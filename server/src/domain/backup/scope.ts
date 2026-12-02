/**
 * What a snapshot takes from the database (decisions/0342): every table of the clinic, its own row, staff and
 * stored files, narrowed by a scope. A full snapshot keeps everything; a filtered one (decisions/0346: only patients,
 * only some appointments) keeps the rows its `narrow` (or `keepRow`) keeps, and only the files whose row it kept,
 * none when `files` is false.
 *
 * Never: read another clinic's rows (clinicData.ts filters by clinic), or read files' bytes (callers do, one at a time).
 */
import { clinicOwnRow, clinicRows, clinicStoredFiles, clinicTables, staffUsers, type RawRow, type StoredFileRef } from '../clinic/clinicData.js';
import type { TableRows } from './layout.js';

/** Which rows a snapshot keeps. `filters` is recorded in the manifest as given. */
export interface SnapshotScope {
    kind: 'full' | 'filtered';
    filters: Record<string, unknown> | null;
    /** For a filtered snapshot: whether a row of `table` is kept. Absent = every row. */
    keepRow?: (table: string, row: RawRow) => boolean;
    /**
     * For a filtered snapshot that must look at every table at once (rows that depend on each other,
     * backup/filtered.ts): the tables it keeps, given all of them. Runs after keepRow.
     */
    narrow?: (tables: TableRows[]) => Promise<TableRows[]>;
    /** Whether stored files go with the kept rows (default true; «عکس‌ها و مدارک» off makes it false). */
    files?: boolean;
}

/** Everything the clinic has. */
export const FULL_SCOPE: SnapshotScope = { kind: 'full', filters: null };

/** The clinic's data within a scope, files as references (no bytes yet). */
export interface ClinicData {
    clinic: RawRow;
    staff: RawRow[];
    tables: TableRows[];
    files: StoredFileRef[];
}

/** Reads the clinic's rows and file references within `scope`. Throws when the clinic does not exist. */
export async function readClinicData(clinicId: number, scope: SnapshotScope = FULL_SCOPE): Promise<ClinicData> {
    const clinic = await clinicOwnRow(clinicId);
    let tables: TableRows[] = [];
    for (const table of await clinicTables()) {
        const all = await clinicRows(clinicId, table);
        tables.push({ table, rows: scope.keepRow ? all.filter((r) => scope.keepRow!(table, r)) : all });
    }
    if (scope.narrow) tables = await scope.narrow(tables);
    const kept = new Map(tables.map((t) => [t.table, new Set(t.rows.map((r) => Number(r.id)))]));
    const narrowed = !!(scope.keepRow || scope.narrow);
    const files = scope.files === false ? [] : (await clinicStoredFiles(clinicId)).filter((f) => !narrowed || kept.get(f.table)?.has(f.rowId));
    return { clinic, staff: await staffUsers(clinicId), tables, files };
}
