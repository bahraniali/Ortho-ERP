/**
 * Group and sum a dataset's rows (decisions/0341): the seam phase 4's reports build on, over the same
 * columns the Excel export writes, so a report's figure and the exported list always agree.
 *
 * Rules it guarantees: only columns the dataset marks `groupable` group and only `summable` ones add up;
 * groups come out in the order their first row came (the dataset's own order); empty values group together
 * as null; a sum treats an empty cell as zero. Instants (`datetime`) group by the clinic's day. A day column
 * may be grouped by week (`day:week`, from Saturday, the Iranian week) or by Jalali month (`day:month`): the
 * group's value is then the ISO day the week or month starts (phase 4, decisions/0345).
 * Never: read the database (the caller loads the rows with registry.loadRows), or round money.
 */
import { ValidationError } from '../../lib/errors.js';
import { addDays, fromJalali, localDate, toJalali, weekday, type IsoDate } from '../../lib/time.js';
import type { Dataset, DatasetCell, DatasetRow } from './types.js';

/** One figure per group: how many rows, or the sum of a summable column. */
export type Measure = { fn: 'count' } | { fn: 'sum'; column: string };

/** One group: the grouping columns' values (by key) and one number per measure, in the measures' order. */
export interface AggregateRow {
    group: Record<string, DatasetCell>;
    values: number[];
}

/** How a day column may be bucketed: by week (from Saturday) or by Jalali month. */
export const BUCKETS = { week: 'هفته', month: 'ماه' } as const;
export type Bucket = keyof typeof BUCKETS;

/** A grouping key split into its column and bucket: `day:month` → day, month; `method` → method, none. */
export function splitGroupKey(key: string): { column: string; bucket: Bucket | null } {
    const [column, bucket] = key.split(':');
    return { column, bucket: bucket && bucket in BUCKETS ? (bucket as Bucket) : null };
}

/** The ISO day the week (Saturday) or the Jalali month of `day` starts. Pure. */
export function bucketStart(day: IsoDate, bucket: Bucket): IsoDate {
    if (bucket === 'week') return addDays(day, -((weekday(day) + 1) % 7));
    const j = toJalali(day);
    return fromJalali(j.jy, j.jm, 1);
}

/**
 * Checks that every grouping key names a groupable column (a bucket only on a day) and every sum a summable
 * one. Errors: ValidationError on `group_by` or `measures`. Pure; the report builder checks a definition with it.
 */
export function checkGrouping(dataset: Dataset, groupBy: readonly string[], measures: readonly Measure[]): void {
    const column = (key: string) => dataset.columns.find((c) => c.key === key);
    for (const key of groupBy) {
        const { column: name, bucket } = splitGroupKey(key);
        const c = column(name);
        if (!c?.groupable || (key.includes(':') && !bucket)) throw ValidationError.of('group_by', `ستون «${key}» برای گروه‌بندی نیست.`);
        if (bucket && c.kind !== 'date' && c.kind !== 'datetime') throw ValidationError.of('group_by', `ستون «${c.label}» تاریخ نیست که هفته یا ماه داشته باشد.`);
    }
    for (const m of measures) if (m.fn === 'sum' && !column(m.column)?.summable) throw ValidationError.of('measures', `ستون «${m.column}» جمع‌زدنی نیست.`);
}

function groupValue(row: DatasetRow, key: string): DatasetCell {
    const { column, bucket } = splitGroupKey(key);
    const v = row[column];
    const plain = v instanceof Date ? localDate(v) : v ?? null;
    return bucket && typeof plain === 'string' && plain ? bucketStart(plain.slice(0, 10), bucket) : plain;
}

/**
 * Rows grouped by `groupBy` (none: one group of all) with each measure per group. Input: the dataset,
 * its loaded rows, the grouping keys (`column`, or `column:week` and `column:month` for a day) and the measures. Errors: ValidationError for a column that
 * is not groupable or summable. No side effects.
 */
export function aggregate(dataset: Dataset, rows: readonly DatasetRow[], groupBy: readonly string[], measures: readonly Measure[]): AggregateRow[] {
    checkGrouping(dataset, groupBy, measures);
    const groups = new Map<string, AggregateRow>();
    for (const row of rows) {
        const group = Object.fromEntries(groupBy.map((k) => [k, groupValue(row, k)]));
        const id = JSON.stringify(groupBy.map((k) => group[k]));
        let g = groups.get(id);
        if (!g) groups.set(id, (g = { group, values: measures.map(() => 0) }));
        measures.forEach((m, i) => (g!.values[i] += m.fn === 'count' ? 1 : Number(row[m.column] ?? 0)));
    }
    return [...groups.values()];
}
