/**
 * Re-keying a clinic's rows and files for its own clinic server (decisions/0367, contract §11.3).
 *
 * The multi-clinic cloud's APP_KEY seals every clinic's values, so it must never leave the cloud. Instead every
 * sealed value of the moving clinic is opened here and sealed again under the clinic server's APP_KEY (v1 form),
 * its blind index made again with that key, and every file opened and sealed again the same way.
 * Responsible for: one row or one file at a time, and the path a file takes on the clinic server (files kept in
 * Ortho Core come down to its disk: a clinic server never keeps files in Core, it must work offline).
 * Guarantees: ids and every other value stay as they are; a value that cannot be opened stops the move with an
 * error naming the table and column (never the value), so nothing arrives half readable.
 * Never: return or log a plain value; write anything.
 */
import { createHash } from 'node:crypto';
import { isSealed, open, type ForeignCrypto } from '../../lib/crypto.js';

/** Columns holding a stored file's path (`core:<id>` or a path under STORAGE_DIR), per table. */
export const FILE_COLUMNS: Readonly<Record<string, readonly string[]>> = {
    documents: ['file_path', 'original_path', 'corrected_path'],
    inbox_files: ['file_path'],
    task_files: ['path'],
    purchases: ['scan_path'],
};

/** Blind indexes that can be made again from the value they index: table → index column → sealed column. */
const BLIND_INDEXES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
    patients: { national_code_hash: 'national_code' },
};

const CORE_PREFIX = 'core:';

/**
 * Where a stored file lives on the clinic server: the same relative path for a file on disk; for one in Ortho
 * Core, `clinics/<clinic>/core/<32 hex>.bin` (the hex from the Core id, so a retry lands on the same name, and the
 * name has the shape the sync of files accepts).
 */
export function desktopPathOf(clinicId: number, stored: string): string {
    if (!stored.startsWith(CORE_PREFIX)) return stored;
    const name = createHash('sha256').update(stored.slice(CORE_PREFIX.length)).digest('hex').slice(0, 32);
    return `clinics/${clinicId}/core/${name}.bin`;
}

/**
 * One row of `table` as the clinic server must hold it: sealed values re-sealed under `target`, blind indexes
 * made again, file paths moved off Core, and a person's platform-admin flag dropped (it means the multi-clinic
 * service, not the clinic). Throws Error naming the table and column of a value this server cannot open.
 */
export function rekeyRow(table: string, row: Record<string, unknown>, clinicId: number, target: ForeignCrypto): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [column, value] of Object.entries(row)) out[column] = typeof value === 'string' && isSealed(value) ? reseal(table, column, value, target) : value;
    for (const [indexColumn, sealedColumn] of Object.entries(BLIND_INDEXES[table] ?? {})) {
        if (indexColumn in row) out[indexColumn] = target.blindIndex(opened(table, sealedColumn, row[sealedColumn]));
    }
    for (const column of FILE_COLUMNS[table] ?? []) {
        if (typeof row[column] === 'string') out[column] = desktopPathOf(clinicId, row[column] as string);
    }
    if (table === 'users' && 'is_platform_admin' in row) out.is_platform_admin = 0;
    return out;
}

function reseal(table: string, column: string, value: string, target: ForeignCrypto): string | null {
    return target.seal(opened(table, column, value));
}

function opened(table: string, column: string, value: unknown): string | null {
    if (typeof value !== 'string') return null;
    try {
        return open(value);
    } catch {
        throw new Error(`A sealed value in ${table}.${column} cannot be opened on this server.`);
    }
}
