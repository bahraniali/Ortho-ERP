/**
 * A dataset's filters read from a query string (decisions/0341): the list page's own parameters, so the
 * export link is the page's URL with the same query.
 *
 * Rules it guarantees: only the dataset's own filter keys are kept; a value that does not fit its kind
 * (an unknown enum key, a malformed date, a non-numeric staff id) is dropped, the way the list page
 * ignores it, never an error; text is trimmed and capped at 200 characters.
 * Never: read the database; a staff id is checked against the clinic by the loader's own query.
 */
import { isIsoDate, jalaliNumeric, type IsoDate } from '../../lib/time.js';
import type { Dataset, DatasetFilter, DateRange, FilterValue, FilterValues } from './types.js';

const MAX_TEXT = 200;

/** The query string's single value for a key (the first when repeated), or ''. */
function single(query: Readonly<Record<string, unknown>>, key: string): string {
    const v = query[key];
    const first = Array.isArray(v) ? v[0] : v;
    return typeof first === 'string' ? first.trim() : '';
}

const isoOrNull = (v: string): IsoDate | null => (isIsoDate(v) ? v : null);

function readOne(f: DatasetFilter, query: Readonly<Record<string, unknown>>): FilterValue | undefined {
    if (f.kind === 'date_range') {
        const range: DateRange = { from: isoOrNull(single(query, `${f.key}_from`)), to: isoOrNull(single(query, `${f.key}_to`)) };
        return range.from || range.to ? range : undefined;
    }
    const raw = single(query, f.key);
    if (!raw) return undefined;
    switch (f.kind) {
        case 'text':
            return raw.slice(0, MAX_TEXT);
        case 'enum':
            return f.options && raw in f.options ? raw : undefined;
        case 'bool':
            return raw === '1' || raw === 'true' ? true : undefined;
        case 'date':
            return isoOrNull(raw) ?? undefined;
        case 'staff':
            return /^\d{1,10}$/.test(raw) ? Number(raw) : undefined;
    }
}

/**
 * The dataset's filters found in a query string (Express's `req.query`), checked. Input: the dataset and
 * the query. Result: only keys the dataset declares, with valid values. No side effects, never throws.
 */
export function parseFilters(dataset: Dataset, query: Readonly<Record<string, unknown>>): FilterValues {
    const out: Record<string, FilterValue> = {};
    for (const f of dataset.filters) {
        const v = readOne(f, query);
        if (v !== undefined) out[f.key] = v;
    }
    return out;
}

/** A text or enum filter's value, or '' when not given. */
export function textFilter(filters: FilterValues, key: string): string {
    const v = filters[key];
    return typeof v === 'string' ? v : '';
}

/** A staff or number filter's value, or null when not given. */
export function idFilter(filters: FilterValues, key: string): number | null {
    const v = filters[key];
    return typeof v === 'number' ? v : null;
}

/** A date range filter's value, or both ends open when not given. */
export function rangeFilter(filters: FilterValues, key: string): DateRange {
    const v = filters[key];
    return typeof v === 'object' && v !== null ? v : { from: null, to: null };
}

/**
 * The filters as Persian lines («وضعیت: قطعی»), for the file's «درباره» sheet: what the person chose, so the
 * file says what it holds. Staff filters show their id (the loader resolved the name already in the rows).
 */
export function describeFilters(dataset: Dataset, filters: FilterValues): string[] {
    return dataset.filters.flatMap((f) => {
        const v = filters[f.key];
        if (v === undefined) return [];
        if (typeof v === 'object') return [`${f.label}: ${v.from ? `از ${jalaliNumeric(v.from)}` : ''} ${v.to ? `تا ${jalaliNumeric(v.to)}` : ''}`.trim()];
        if (f.kind === 'enum') return [`${f.label}: ${f.options?.[String(v)] ?? v}`];
        if (f.kind === 'date') return [`${f.label}: ${jalaliNumeric(String(v))}`];
        if (f.kind === 'bool') return [`${f.label}: بله`];
        return [`${f.label}: ${v}`];
    });
}
