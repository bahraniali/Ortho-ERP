/**
 * What a report is (decisions/0345): a dataset (domain/datasets), its filters in the list page's own query
 * form, an optional period said in words, up to two groupings, one to four measures and a chart kind. Ready
 * reports (ready.ts) and the ones people save from «گزارش‌ساز» (saved.ts) are both this shape.
 *
 * Rules it guarantees: a definition is checked against its dataset as it is today, every time it is read,
 * since datasets change (a column or filter may go): only the dataset's own filter keys with valid values,
 * a period only on one of its date ranges, groupings only on groupable columns (a day by week or month),
 * sums only of summable ones. A definition that no longer fits throws, it is never run half-way.
 * Never: decide who may see a report (catalogue.ts) or read rows (run.ts).
 */
import { ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { checkGrouping, type Measure } from '../datasets/aggregate.js';
import { parseFilters } from '../datasets/filters.js';
import { DATASETS } from '../datasets/registry.js';
import type { Dataset, FilterValues } from '../datasets/types.js';
import { PERIOD_PRESETS, type PeriodPreset } from './periods.js';

/** How a report draws its first measure: bars, a line (for time), or only the table. */
export const CHART_KINDS = { bar: 'میله‌ای', line: 'خطی', none: 'فقط جدول' } as const;
export type ChartKind = keyof typeof CHART_KINDS;

/** The most groupings and measures a report has: two groupings read as a table, more would not. */
export const MAX_GROUPS = 2;
export const MAX_MEASURES = 4;

/** A report as stored: see the module's header. */
export interface ReportDefinition {
    dataset: string;
    /** Filters as the list page's query parameters (`status: 'paid'`, `period_from: '2026-01-01'`). */
    filters: Record<string, string>;
    /** A date range filter of the dataset set from a period in words when the report opens; null for none. */
    period: { filter: string; preset: PeriodPreset } | null;
    /** Grouping keys: `column`, or `column:week` / `column:month` for a day. */
    group_by: string[];
    measures: Measure[];
    chart: ChartKind;
}

const measureSchema = z.discriminatedUnion('fn', [z.object({ fn: z.literal('count') }), z.object({ fn: z.literal('sum'), column: z.string().min(1).max(40) })]);

const schema = z.object({
    dataset: z.string().min(1).max(40),
    filters: z.record(z.string().max(60), z.string().max(200)).default({}),
    period: z.object({ filter: z.string().min(1).max(40), preset: z.enum(Object.keys(PERIOD_PRESETS) as [PeriodPreset, ...PeriodPreset[]]) }).nullable().default(null),
    group_by: z.array(z.string().min(1).max(60)).max(MAX_GROUPS).default([]),
    measures: z.array(measureSchema).min(1).max(MAX_MEASURES),
    chart: z.enum(Object.keys(CHART_KINDS) as [ChartKind, ...ChartKind[]]).default('bar'),
});

/** Checked filter values back in the list page's query form: a range as `<key>_from`/`<key>_to`, yes as "1". Pure. */
export function filterQuery(dataset: Dataset, values: FilterValues): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of dataset.filters) {
        const v = values[f.key];
        if (v === undefined) continue;
        if (typeof v === 'object') {
            if (v.from) out[`${f.key}_from`] = v.from;
            if (v.to) out[`${f.key}_to`] = v.to;
        } else out[f.key] = v === true ? '1' : String(v);
    }
    return out;
}

/** The dataset a definition names. Errors: ValidationError on `dataset` for one that does not exist (any more). */
export function definitionDataset(key: string): Dataset {
    const found = DATASETS.find((d) => d.key === key);
    if (!found) throw ValidationError.of('dataset', 'این فهرست دیگر در گزارش‌ها نیست.');
    return found;
}

/**
 * A definition checked against its dataset as it is now. Input: anything (a form's JSON, a stored row).
 * Result: the definition, filters reduced to what the dataset reads. Errors: ValidationError naming the field
 * (`dataset`, `filters`, `period`, `group_by`, `measures`) that does not fit. Pure but for the registry.
 */
export function checkDefinition(input: unknown): ReportDefinition {
    const v = parse(schema, input);
    const dataset = definitionDataset(v.dataset);
    const filters = filterQuery(dataset, parseFilters(dataset, v.filters));
    const dropped = Object.keys(v.filters).filter((k) => v.filters[k] !== '' && !(k in filters));
    if (dropped.length) throw ValidationError.of('filters', `فیلتر «${dropped[0]}» در این فهرست نیست یا مقدارش درست نیست.`);
    if (v.period && !dataset.filters.some((f) => f.key === v.period!.filter && f.kind === 'date_range')) throw ValidationError.of('period', 'این فهرست چنین بازهٔ تاریخی ندارد.');
    if (new Set(v.group_by).size !== v.group_by.length) throw ValidationError.of('group_by', 'یک ستون دو بار برای گروه‌بندی آمده است.');
    checkGrouping(dataset, v.group_by, v.measures);
    return { dataset: dataset.key, filters, period: v.period, group_by: v.group_by, measures: v.measures, chart: v.chart };
}
