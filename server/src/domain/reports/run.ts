/**
 * Running a report (decisions/0345): its dataset's rows with the definition's filters (and the ones the
 * person changed on the page), grouped and summed by datasets/aggregate.ts, presented for the page, the
 * dashboard's pins and the Excel file.
 *
 * Rules it guarantees:
 * - the figures are aggregate's over the same rows the list's «خروجی اکسل» exports, so a report and its list
 *   always agree; at most MAX_REPORT_ROWS rows are read and the result says when more matched;
 * - a period in words is turned into days on the day it runs (periods.ts); a report scoped to the viewer
 *   («من») always has its staff filter set to the viewer, whatever the page sends;
 * - groups in time read oldest first, other groups largest first; labels are Persian (Jalali months, weeks
 *   from Saturday, enum labels, «بله»/«خیر»);
 * - the Excel file holds the grouped sheet, the rows behind it and a «درباره» sheet; it is audited.
 * Never: check who may see the report (catalogue.ts does, before calling), or hold a sealed field (no
 * dataset reads one).
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { hhmm, JALALI_MONTHS, jalaliNumeric, localDate, localMinutes, toJalali, type IsoDate } from '../../lib/time.js';
import { writeXlsx, type XlsxCell, type XlsxSheet } from '../../lib/xlsx.js';
import { audit } from '../audit/audit.js';
import { aggregate, splitGroupKey, type AggregateRow, type Measure } from '../datasets/aggregate.js';
import { MAX_EXPORT_ROWS, datasetSheet, presentCell } from '../datasets/export.js';
import { describeFilters, parseFilters } from '../datasets/filters.js';
import { canSeeDataset, loadRows } from '../datasets/registry.js';
import type { Dataset, DatasetCell, DatasetFilter, DatasetRow } from '../datasets/types.js';
import type { AuthUser } from '../identity/users.js';
import { definitionDataset, filterQuery, type ChartKind, type ReportDefinition } from './definition.js';
import { isPreset, presetRange, type PeriodPreset } from './periods.js';

/** The most rows a report reads: the same cap as «خروجی اکسل», so the report covers what the file would. */
export const MAX_REPORT_ROWS = MAX_EXPORT_ROWS;
/** How many of the rows behind a report the page lists under it. */
export const LIST_ROWS = 200;
/** How many points a pinned report's small chart draws. */
const SERIES_POINTS = 12;

/** What the page sends: the filter form's values (`f=1` marks a submitted form) and a period's name or `custom`. */
export type ReportQuery = Readonly<Record<string, unknown>>;

/** How to run: the page's query, the staff filter fixed to the viewer for a «من» report, and the day it is. */
export interface RunOptions {
    query?: ReportQuery;
    /** The dataset's staff filter that always holds the viewer (a doctor's own report), or null. */
    own?: string | null;
    today?: IsoDate;
}

/** A measure's heading and how its numbers read. */
export interface MeasureHead {
    label: string;
    kind: 'number' | 'money';
}

/** A ran report, ready to draw. */
export interface ReportResult {
    dataset: { key: string; label: string };
    group_columns: Array<{ key: string; label: string }>;
    measures: MeasureHead[];
    groups: Array<{ labels: string[]; values: number[] }>;
    /** Each measure over every row. */
    totals: number[];
    /** The first measure by the first grouping, in the groups' order (the chart's points). */
    series: Array<{ label: string; value: number }>;
    chart: ChartKind;
    /** The rows behind it (the first LIST_ROWS), as the list shows them. */
    rows: { columns: Array<{ key: string; label: string; kind: string }>; cells: XlsxCell[][] };
    count: number;
    truncated: boolean;
    /** The filters it ran with: in words, as the form's values, and the period's name (null: chosen days). */
    filters: { described: string[]; values: Record<string, string>; preset: PeriodPreset | null; period_filter: string | null; own: string | null };
}

const single = (query: ReportQuery, key: string): string => {
    const v = query[key];
    const first = Array.isArray(v) ? v[0] : v;
    return typeof first === 'string' ? first.trim() : '';
};

const queryKeys = (f: DatasetFilter): string[] => (f.kind === 'date_range' ? [`${f.key}_from`, `${f.key}_to`] : [f.key]);

/**
 * The filters a report runs with: the definition's, replaced by the page's form when it was sent, the period
 * in words turned into days, and the viewer in a «من» report's staff filter.
 */
function effectiveQuery(dataset: Dataset, def: ReportDefinition, opts: RunOptions, staffId: number | null): { query: Record<string, string>; preset: PeriodPreset | null } {
    const asked = opts.query ?? {};
    const query: Record<string, string> = { ...def.filters };
    const formSent = single(asked, 'f') === '1';
    if (formSent) {
        for (const key of dataset.filters.flatMap(queryKeys)) {
            delete query[key];
            const v = single(asked, key);
            if (v) query[key] = v;
        }
    }
    const askedPreset = single(asked, 'preset');
    const preset = !def.period ? null : formSent ? (isPreset(askedPreset) ? askedPreset : null) : def.period.preset;
    if (def.period && preset) {
        const range = presetRange(preset, opts.today ?? localDate());
        query[`${def.period.filter}_from`] = range.from!;
        query[`${def.period.filter}_to`] = range.to!;
    }
    if (opts.own) {
        if (!staffId) throw new HttpError(403);
        query[opts.own] = String(staffId);
    }
    return { query, preset };
}

/** A group's value in words. */
function groupLabel(dataset: Dataset, key: string, value: DatasetCell): string {
    if (value === null || value === '') return 'نامشخص';
    const { column, bucket } = splitGroupKey(key);
    if (bucket === 'month') {
        const j = toJalali(String(value));
        return `${JALALI_MONTHS[j.jm - 1]} ${j.jy}`;
    }
    if (bucket === 'week') return `هفتهٔ ${jalaliNumeric(String(value))}`;
    const c = dataset.columns.find((x) => x.key === column)!;
    return String(presentCell(c, value) ?? 'نامشخص');
}

const isTime = (dataset: Dataset, key: string) => {
    const { column, bucket } = splitGroupKey(key);
    const kind = dataset.columns.find((c) => c.key === column)?.kind;
    return !!bucket || kind === 'date' || kind === 'datetime';
};

/** Time oldest first (then the largest), anything else largest first. */
function sortGroups(dataset: Dataset, groupBy: readonly string[], groups: AggregateRow[]): AggregateRow[] {
    if (!groupBy.length) return groups;
    const first = groupBy[0];
    const byValue = (a: AggregateRow, b: AggregateRow) => (b.values[0] ?? 0) - (a.values[0] ?? 0);
    if (!isTime(dataset, first)) return [...groups].sort(byValue);
    return [...groups].sort((a, b) => String(a.group[first] ?? '').localeCompare(String(b.group[first] ?? '')) || byValue(a, b));
}

function measureHead(dataset: Dataset, m: Measure): MeasureHead {
    if (m.fn === 'count') return { label: 'تعداد', kind: 'number' };
    const c = dataset.columns.find((x) => x.key === m.column)!;
    return { label: `جمع ${c.label}`, kind: c.kind === 'money' ? 'money' : 'number' };
}

function seriesOf(dataset: Dataset, groupBy: readonly string[], groups: AggregateRow[]): ReportResult['series'] {
    if (!groupBy.length) return [];
    const points = new Map<string, { label: string; value: number }>();
    for (const g of groups) {
        const id = JSON.stringify(g.group[groupBy[0]]);
        const p = points.get(id) ?? { label: groupLabel(dataset, groupBy[0], g.group[groupBy[0]]), value: 0 };
        p.value += g.values[0] ?? 0;
        points.set(id, p);
    }
    const all = [...points.values()];
    return isTime(dataset, groupBy[0]) ? all.slice(-SERIES_POINTS) : all.slice(0, SERIES_POINTS);
}

/** The loaded rows and the run's result. */
interface Ran {
    dataset: Dataset;
    rows: DatasetRow[];
    result: ReportResult;
}

async function run(user: AuthUser, def: ReportDefinition, opts: RunOptions): Promise<Ran> {
    const dataset = definitionDataset(def.dataset);
    if (!canSeeDataset(user, dataset)) throw new HttpError(403);
    const { query, preset } = effectiveQuery(dataset, def, opts, user.clinic?.staffId ?? null);
    const filters = parseFilters(dataset, query);
    const { rows, truncated } = await loadRows(dataset, user.clinic!.clinicId, filters, MAX_REPORT_ROWS);
    const groups = sortGroups(dataset, def.group_by, aggregate(dataset, rows, def.group_by, def.measures));
    const totals = def.measures.map((_, i) => groups.reduce((sum, g) => sum + (g.values[i] ?? 0), 0));
    const sheet = datasetSheet(dataset, rows.slice(0, LIST_ROWS));
    const result: ReportResult = {
        dataset: { key: dataset.key, label: dataset.label },
        group_columns: def.group_by.map((key) => {
            const { column, bucket } = splitGroupKey(key);
            const label = dataset.columns.find((c) => c.key === column)!.label;
            return { key, label: bucket === 'week' ? 'هفته' : bucket === 'month' ? 'ماه' : label };
        }),
        measures: def.measures.map((m) => measureHead(dataset, m)),
        groups: def.group_by.length ? groups.map((g) => ({ labels: def.group_by.map((k) => groupLabel(dataset, k, g.group[k])), values: g.values })) : [],
        totals,
        series: seriesOf(dataset, def.group_by, groups),
        chart: def.chart,
        rows: { columns: dataset.columns.map((c) => ({ key: c.key, label: c.label, kind: c.kind })), cells: sheet.rows },
        count: rows.length,
        truncated,
        filters: { described: describeFilters(dataset, filters), values: filterQuery(dataset, filters), preset, period_filter: def.period?.filter ?? null, own: opts.own ?? null },
    };
    return { dataset, rows, result };
}

/**
 * Run a report for the person. Input: the person, a checked definition, the page's query and a «من» scope.
 * Result: the figures to draw. Errors: HttpError 403 when they may not see its dataset (or a «من» report
 * without a staff row). No side effects.
 */
export async function runReport(user: AuthUser, def: ReportDefinition, opts: RunOptions = {}): Promise<ReportResult> {
    return (await run(user, def, opts)).result;
}

/** The file the person downloads. */
export interface ReportFile {
    name: string;
    asciiName: string;
    bytes: Uint8Array;
}

/**
 * The report as .xlsx: the grouped sheet (with its total), the rows behind it and «درباره». Input as
 * runReport, plus the report's title and key. Errors as runReport. Side effect: audit `report.exported`
 * (report, dataset, filters, rows; never the data).
 */
export async function reportWorkbook(user: AuthUser, title: string, ref: string, def: ReportDefinition, opts: RunOptions = {}): Promise<ReportFile> {
    const { dataset, rows, result } = await run(user, def, opts);
    const money = (h: MeasureHead) => (h.kind === 'money' ? 'money' : 'number') as 'money' | 'number';
    const summary: XlsxSheet = {
        name: 'گزارش',
        columns: [...result.group_columns.map((c) => ({ header: c.label, width: 20 })), ...result.measures.map((m) => ({ header: m.label, width: 18, format: money(m) }))],
        rows: [
            ...result.groups.map((g) => [...g.labels, ...g.values]),
            [...result.group_columns.map((_, i) => (i === 0 ? 'جمع' : null)), ...result.totals],
        ],
    };
    if (!result.group_columns.length) summary.rows = [result.totals];
    const now = new Date();
    const about: XlsxSheet = {
        name: 'درباره',
        columns: [{ header: 'مورد', width: 14 }, { header: 'مقدار', width: 70, format: 'number' }],
        rows: [
            ['گزارش', title],
            ['فهرست', dataset.label],
            ['زمان تهیه', `${jalaliNumeric(localDate(now))} ${hhmm(localMinutes(now))}`],
            ['تعداد ردیف', rows.length],
            ['فیلترها', result.filters.described.join(' · ') || 'بدون فیلتر'],
            ['مبالغ', 'به ریال'],
            ...(result.truncated ? [['توجه', `فقط ${MAX_REPORT_ROWS.toLocaleString('fa-IR')} ردیف اول خوانده شد؛ بازه را کوتاه‌تر کنید.`] as XlsxCell[]] : []),
        ],
    };
    const bytes = writeXlsx([summary, datasetSheet(dataset, rows), about]);
    await audit('report.exported', null, { report: ref, dataset: dataset.key, filters: result.filters.values, rows: rows.length, truncated: result.truncated });
    const today = localDate();
    return { name: `${title}-${jalaliNumeric(today).replace(/\//g, '-')}.xlsx`, asciiName: `report-${today}.xlsx`, bytes };
}

/** The clinic's active staff as a picker's options (a report's staff filter). No side effects. */
export async function staffOptions(clinicId: number): Promise<Array<{ id: number; name: string; clinician: boolean }>> {
    const rows = await db()
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['s.id', 'u.name', 's.is_clinician'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_active', '=', 1)
        .orderBy('u.name')
        .execute();
    return rows.map((r) => ({ id: r.id, name: r.name, clinician: !!r.is_clinician }));
}
