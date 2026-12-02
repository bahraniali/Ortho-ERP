/**
 * «خروجی اکسل» (decisions/0341): one dataset with the list page's filters, as an .xlsx file the person
 * downloads: a sheet of the rows as the list shows them, and a «درباره» sheet saying what the file holds.
 *
 * Rules it guarantees:
 * - only a person holding the dataset's own permission gets it (the route asks `data.export` too);
 * - at most MAX_EXPORT_ROWS rows; when more matched, the «درباره» sheet says the file was cut and how;
 * - money stays rials as numbers with a thousands separator, days are Jalali text («1405/08/24»), enums
 *   their Persian labels, yes/no «بله»/«خیر»;
 * - every export is audited `data.exported` with the dataset, the filters and the row count.
 * Never: put the rows, a national code or medical alerts in the audit or the file (the datasets never
 * read them), or write another clinic's rows.
 */
import { hhmm, jalaliNumeric, localDate, localMinutes } from '../../lib/time.js';
import { HttpError } from '../../lib/errors.js';
import { writeXlsx, type XlsxCell, type XlsxColumn, type XlsxFormat, type XlsxSheet } from '../../lib/xlsx.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { describeFilters, parseFilters } from './filters.js';
import { canSeeDataset, datasetOf, loadRows } from './registry.js';
import type { ColumnKind, Dataset, DatasetCell, DatasetColumn, DatasetRow, FilterValues } from './types.js';

/**
 * The most rows one file holds: enough for any clinic's year of visits, small enough to build in memory and
 * open in Excel without waiting (decided by the development team under the owner's go 2026-11-15; to review).
 */
export const MAX_EXPORT_ROWS = 50_000;

/** The file the person downloads. */
export interface ExportFile {
    /** Persian name with the Jalali day, e.g. «بیماران-1405-08-24.xlsx». */
    name: string;
    /** The same in ASCII for old browsers (`patients-2026-11-15.xlsx`). */
    asciiName: string;
    bytes: Uint8Array;
    rows: number;
    truncated: boolean;
}

const WIDTHS: Record<ColumnKind, number> = { text: 16, number: 10, money: 16, date: 12, datetime: 18, enum: 14, bool: 8 };
const FORMATS: Record<ColumnKind, XlsxFormat> = { text: 'text', number: 'number', money: 'money', date: 'text', datetime: 'text', enum: 'text', bool: 'text' };

/** A raw value as the file shows it (see the module's rules). */
export function presentCell(column: DatasetColumn, value: DatasetCell | undefined): XlsxCell {
    if (value === null || value === undefined || value === '') return null;
    switch (column.kind) {
        case 'number':
        case 'money':
            return Number(value);
        case 'date':
            return jalaliNumeric(value instanceof Date ? localDate(value) : String(value).slice(0, 10));
        case 'datetime':
            return value instanceof Date ? `${jalaliNumeric(localDate(value))} ${hhmm(localMinutes(value))}` : String(value);
        case 'enum':
            return column.labels?.[String(value)] ?? String(value);
        case 'bool':
            return value ? 'بله' : 'خیر';
        default:
            return String(value);
    }
}

/** The rows' sheet: the dataset's columns as headers, each row presented. */
export function datasetSheet(dataset: Dataset, rows: readonly DatasetRow[]): XlsxSheet {
    const columns: XlsxColumn[] = dataset.columns.map((c) => ({ header: c.label, width: c.width ?? WIDTHS[c.kind], format: FORMATS[c.kind] }));
    return { name: dataset.label, columns, rows: rows.map((r) => dataset.columns.map((c) => presentCell(c, r[c.key]))) };
}

/** The «درباره» sheet: which list, when, with which filters, how many rows, and whether it was cut. */
function aboutSheet(dataset: Dataset, filters: FilterValues, rows: number, truncated: boolean): XlsxSheet {
    const now = new Date();
    const lines: XlsxCell[][] = [
        ['فهرست', dataset.label],
        ['زمان تهیه', `${jalaliNumeric(localDate(now))} ${hhmm(localMinutes(now))}`],
        ['تعداد ردیف', rows],
        ['فیلترها', describeFilters(dataset, filters).join(' · ') || 'بدون فیلتر'],
        ['مبالغ', 'به ریال'],
    ];
    if (truncated) lines.push(['توجه', `فقط ${MAX_EXPORT_ROWS.toLocaleString('fa-IR')} ردیف اول در این فایل است. برای بقیه، فهرست را با فیلتر (مثلاً بازهٔ تاریخ) کوچک‌تر کنید.`]);
    return { name: 'درباره', columns: [{ header: 'مورد', width: 14 }, { header: 'مقدار', width: 70, format: 'number' }], rows: lines };
}

/**
 * The dataset `key` as an .xlsx, with the filters read from the list page's query string. Input: the
 * signed-in person, the key, Express's `req.query`. Result: the file and its row count. Errors: HttpError
 * 404 for an unknown dataset, 403 without its permission. Side effect: audit `data.exported` (dataset,
 * filters, rows, truncated; never the data).
 */
export async function exportDataset(user: AuthUser, key: string, query: Readonly<Record<string, unknown>>): Promise<ExportFile> {
    const dataset = datasetOf(key);
    if (!canSeeDataset(user, dataset)) throw new HttpError(403);
    const clinicId = user.clinic!.clinicId;
    const filters = parseFilters(dataset, query);
    const { rows, truncated } = await loadRows(dataset, clinicId, filters, MAX_EXPORT_ROWS);
    const bytes = writeXlsx([datasetSheet(dataset, rows), aboutSheet(dataset, filters, rows.length, truncated)]);
    await audit('data.exported', null, { dataset: dataset.key, filters, rows: rows.length, truncated });
    const today = localDate();
    return { name: `${dataset.label}-${jalaliNumeric(today).replace(/\//g, '-')}.xlsx`, asciiName: `${dataset.key}-${today}.xlsx`, bytes, rows: rows.length, truncated };
}
