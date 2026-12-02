/**
 * JSON columns: MariaDB stores JSON as LONGTEXT, so values are written as strings and read back here.
 * Never: throw on a malformed stored value; the reader's fallback answers instead.
 */
/** JSON columns come back as strings from MariaDB (JSON is LONGTEXT there). */
export function readJson<T>(v: unknown, fallback: T): T {
    if (v === null || v === undefined || v === '') return fallback;
    if (typeof v !== 'string') return v as T;
    try {
        return JSON.parse(v) as T;
    } catch {
        return fallback;
    }
}

export const toJson = (v: unknown): string => JSON.stringify(v ?? null);
