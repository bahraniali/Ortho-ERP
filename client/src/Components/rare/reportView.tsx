/**
 * The pieces of «گزارش‌ها» (decisions/0345) that the report page, «گزارش‌ساز» and «خانه»'s pinned reports share:
 * the shapes the server sends (domain/reports/run.ts), a simple chart in plain CSS and SVG (no chart library:
 * the existing reports draw tables and tiles the same way), the grouped table with its total, the rows behind
 * it, the filter form drawn from the dataset's own filters, and the pins card.
 * Rules: every figure is the server's (the chart draws `series`, the table `groups` and `totals`); money is shown
 * in the clinic's unit through `money()`; nothing here decides who may see a report.
 * Here in `Components/rare/` (the background `setup` file): «خانه» loads it with `lazy()` only for someone with pins.
 */
import { Link, router } from '@inertiajs/react';
import { useEffect, useState, type FormEvent } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { EmptyState, Field } from '@/Components/ui';
import { faNum, money } from '@/lib/format';
import { getJson, isAbort } from '@/lib/http';
import { Pin } from '@/lib/icons';

/** A measure's heading: domain/reports/run.ts `MeasureHead`. */
export interface MeasureHead { label: string; kind: 'number' | 'money' }

/** A ran report: domain/reports/run.ts `ReportResult`. */
export interface ReportResult {
    dataset: { key: string; label: string };
    group_columns: Array<{ key: string; label: string }>;
    measures: MeasureHead[];
    groups: Array<{ labels: string[]; values: number[] }>;
    totals: number[];
    series: Array<{ label: string; value: number }>;
    chart: 'bar' | 'line' | 'none';
    rows: { columns: Array<{ key: string; label: string; kind: string }>; cells: Array<Array<string | number | null>> };
    count: number;
    truncated: boolean;
    filters: { described: string[]; values: Record<string, string>; preset: string | null; period_filter: string | null; own: string | null };
}

/** A dataset as the filter form and the builder draw it (controllers/reports.ts `datasetShape`). */
export interface DatasetShape {
    key: string;
    label: string;
    filters: Array<{ key: string; label: string; kind: 'text' | 'enum' | 'bool' | 'date' | 'date_range' | 'staff'; options: Record<string, string> | null }>;
    columns: Array<{ key: string; label: string; kind: string; groupable: boolean; summable: boolean }>;
    staff: Array<{ id: number; name: string; clinician: boolean }>;
}

/** A value as its measure reads: rials in the clinic's unit, or a plain number. */
export const valueOf = (kind: MeasureHead['kind'], v: number) => (kind === 'money' ? money(v) : faNum(v));

/** The chart of the first measure by the first grouping: horizontal bars (they fit a phone in RTL) or a line. */
export function ReportChart({ series, kind, measure, small = false }: { series: ReportResult['series']; kind: ReportResult['chart']; measure: MeasureHead; small?: boolean }) {
    if (kind === 'none' || series.length < 1) return null;
    const max = Math.max(...series.map((p) => p.value), 0);
    if (kind === 'line' && series.length > 1) return <LineChart series={series} max={max} measure={measure} small={small} />;
    return (
        <ul className="space-y-1.5" aria-label={measure.label}>
            {series.map((p) => (
                <li key={p.label} className="grid grid-cols-[minmax(5rem,9rem)_1fr_auto] items-center gap-2 text-[13px]">
                    <span className="truncate text-muted" title={p.label}>{p.label}</span>
                    <span className="h-3 rounded bg-canvas"><span className="block h-3 rounded bg-brand-500" style={{ width: `${max > 0 ? Math.max(1, (p.value / max) * 100) : 0}%` }} /></span>
                    <span className="tabular-nums">{valueOf(measure.kind, p.value)}</span>
                </li>
            ))}
        </ul>
    );
}

/** A line over time, oldest on the right (RTL), with the first and last labels and the highest value. */
function LineChart({ series, max, measure, small }: { series: ReportResult['series']; max: number; measure: MeasureHead; small: boolean }) {
    const width = 300;
    const height = small ? 60 : 140;
    const x = (i: number) => width - (i / (series.length - 1)) * width;
    const y = (v: number) => height - 4 - (max > 0 ? (v / max) * (height - 12) : 0);
    const points = series.map((p, i) => `${x(i)},${y(p.value)}`).join(' ');
    return (
        <figure>
            <svg viewBox={`-6 0 ${width + 12} ${height}`} className="w-full" style={{ height }} role="img" aria-label={`${measure.label}: ${series.map((p) => `${p.label} ${valueOf(measure.kind, p.value)}`).join('، ')}`}>
                <line x1={0} x2={width} y1={height - 4} y2={height - 4} className="stroke-line" strokeWidth={1} />
                <polyline points={points} fill="none" className="stroke-brand-500" strokeWidth={2} strokeLinejoin="round" />
                {series.map((p, i) => <circle key={p.label} cx={x(i)} cy={y(p.value)} r={2.5} className="fill-brand-600"><title>{`${p.label}: ${valueOf(measure.kind, p.value)}`}</title></circle>)}
            </svg>
            {!small && (
                <figcaption className="mt-1 flex justify-between text-[12px] text-muted">
                    <span>{series[0].label}</span>
                    <span>بیشترین: {valueOf(measure.kind, max)}</span>
                    <span>{series[series.length - 1].label}</span>
                </figcaption>
            )}
        </figure>
    );
}

const th = 'px-4 py-2 font-normal';

/** The grouped table with its total row; without groupings, the totals alone. */
export function GroupTable({ result }: { result: ReportResult }) {
    if (!result.group_columns.length) {
        return (
            <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4 sm:px-5">
                {result.measures.map((m, i) => (
                    <div key={m.label} className="rounded-xl border border-line px-3 py-2"><p className="text-[12px] text-muted">{m.label}</p><p className="text-lg font-bold">{valueOf(m.kind, result.totals[i] ?? 0)}</p></div>
                ))}
            </div>
        );
    }
    if (!result.groups.length) return <EmptyState title="با این فیلترها چیزی برای شمردن نیست" />;
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
                <thead className="text-muted"><tr className="border-b border-line text-right">
                    {result.group_columns.map((c) => <th key={c.key} className={th}>{c.label}</th>)}
                    {result.measures.map((m) => <th key={m.label} className={th}>{m.label}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-line">
                    {result.groups.map((g, i) => (
                        <tr key={i}>
                            {g.labels.map((l, j) => <td key={j} className="px-4 py-2">{l}</td>)}
                            {g.values.map((v, j) => <td key={`v${j}`} className="px-4 py-2 tabular-nums">{valueOf(result.measures[j].kind, v)}</td>)}
                        </tr>
                    ))}
                    <tr className="font-medium">
                        <td className="px-4 py-2" colSpan={result.group_columns.length}>جمع</td>
                        {result.totals.map((v, j) => <td key={j} className="px-4 py-2 tabular-nums">{valueOf(result.measures[j].kind, v)}</td>)}
                    </tr>
                </tbody>
            </table>
        </div>
    );
}

/** One row cell as the list shows it (the server already wrote days as Jalali text and enums in words). */
const cellText = (kind: string, v: string | number | null) => (v === null ? '—' : typeof v === 'number' ? (kind === 'money' ? money(v) : kind === 'number' ? faNum(v) : String(v)) : v);

/** The rows behind the report, the first ones only (the Excel file has them all). */
export function RowsTable({ result }: { result: ReportResult }) {
    const { columns, cells } = result.rows;
    if (!cells.length) return <EmptyState title="ردیفی نیست" />;
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
                <thead className="text-muted"><tr className="border-b border-line text-right">{columns.map((c) => <th key={c.key} className={`${th} whitespace-nowrap`}>{c.label}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">
                    {cells.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className="whitespace-nowrap px-4 py-2">{cellText(columns[j].kind, v)}</td>)}</tr>)}
                </tbody>
            </table>
            {result.count > cells.length && <p className="px-4 py-2 text-[12px] text-faint">{faNum(cells.length)} ردیف از {faNum(result.count)} ردیف؛ همه در خروجی اکسل.</p>}
        </div>
    );
}

/**
 * The filter form drawn from the dataset's filters. `values` are the report's current ones (the server's); a
 * period may be one of `presets` or chosen days. On «نمایش» it sends them back with `f=1`, so the server knows
 * the form replaces the report's own filters. A «من» report's own staff filter is not offered.
 */
export function FilterForm({ dataset, result, presets, onApply }: { dataset: DatasetShape; result: ReportResult; presets: Record<string, string>; onApply: (query: Record<string, string>) => void }) {
    const [values, setValues] = useState<Record<string, string>>(result.filters.values);
    const [preset, setPreset] = useState<string>(result.filters.preset ?? 'custom');
    useEffect(() => {
        setValues(result.filters.values);
        setPreset(result.filters.preset ?? 'custom');
    }, [result]);
    const set = (k: string, v: string) => setValues((s) => ({ ...s, [k]: v }));
    const submit = (e: FormEvent) => {
        e.preventDefault();
        const query: Record<string, string> = { f: '1', ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '')) };
        if (result.filters.period_filter && preset !== 'custom') {
            query.preset = preset;
            delete query[`${result.filters.period_filter}_from`];
            delete query[`${result.filters.period_filter}_to`];
        }
        onApply(query);
    };
    const shown = dataset.filters.filter((f) => f.key !== result.filters.own && f.kind !== 'text');
    if (!shown.length) return null;
    return (
        <form onSubmit={submit} className="grid gap-3 p-4 sm:grid-cols-2 sm:px-5 lg:grid-cols-3 print:hidden">
            {shown.map((f) => {
                if (f.kind === 'date_range') {
                    const isPeriod = f.key === result.filters.period_filter;
                    return (
                        <Field key={f.key} label={f.label} className="sm:col-span-2 lg:col-span-3">
                            {isPeriod && (
                                <select className="input mb-2 sm:max-w-64" value={preset} onChange={(e) => setPreset(e.target.value)} aria-label={`${f.label}: بازهٔ آماده`}>
                                    {Object.entries(presets).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                                    <option value="custom">روزهای دلخواه</option>
                                </select>
                            )}
                            {(!isPeriod || preset === 'custom') && (
                                <div className="grid gap-2 sm:grid-cols-2">
                                    <div className="flex items-center gap-2"><span className="w-5 shrink-0 text-[13px] text-muted">از</span><div className="min-w-0 flex-1"><JalaliDateInput optional value={values[`${f.key}_from`] ?? ''} onChange={(v) => set(`${f.key}_from`, v ?? '')} /></div></div>
                                    <div className="flex items-center gap-2"><span className="w-5 shrink-0 text-[13px] text-muted">تا</span><div className="min-w-0 flex-1"><JalaliDateInput optional value={values[`${f.key}_to`] ?? ''} onChange={(v) => set(`${f.key}_to`, v ?? '')} /></div></div>
                                </div>
                            )}
                        </Field>
                    );
                }
                if (f.kind === 'bool') {
                    return (
                        <label key={f.key} className="flex items-center gap-2 self-end text-[14px]">
                            <input type="checkbox" checked={values[f.key] === '1'} onChange={(e) => set(f.key, e.target.checked ? '1' : '')} />{f.label}
                        </label>
                    );
                }
                if (f.kind === 'date') return <Field key={f.key} label={f.label}><JalaliDateInput optional value={values[f.key] ?? ''} onChange={(v) => set(f.key, v ?? '')} /></Field>;
                const options = f.kind === 'staff' ? dataset.staff.map((s) => [String(s.id), s.name] as const) : Object.entries(f.options ?? {});
                return (
                    <Field key={f.key} label={f.label}>
                        <select className="input" value={values[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)}>
                            <option value="">همه</option>
                            {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                        </select>
                    </Field>
                );
            })}
            <div className="flex items-end sm:col-span-2 lg:col-span-3"><button type="submit" className="btn-secondary">نمایش</button></div>
        </form>
    );
}

/** A pin as «خانه» lists it (domain/reports/pins.ts `PinView`) and its figure (`PinData`). */
export interface PinView { id: number; ref: string; title: string; display: 'figure' | 'chart' }
interface PinData extends PinView { headline: MeasureHead & { value: number }; series: ReportResult['series']; chart: ReportResult['chart']; count: number }

/** One pinned report: its headline figure, or a small chart, fetched on its own after the first paint. */
function PinTile({ pin }: { pin: PinView }) {
    const [data, setData] = useState<PinData | null | 'failed'>(null);
    const [tries, setTries] = useState(0);
    useEffect(() => {
        const ctrl = new AbortController();
        setData(null);
        getJson<{ data: PinData }>(route('dashboard.pin', pin.id), { signal: ctrl.signal }).then((r) => setData(r.data), (e) => !isAbort(e) && setData('failed'));
        return () => ctrl.abort();
    }, [pin.id, tries]);
    // A failed tile is not a link, so its «دوباره» is a button of its own (a button inside a link is not allowed).
    if (data === 'failed') {
        return (
            <div className="rounded-xl border border-line px-3 py-2" role="alert">
                <p className="flex items-center gap-1 text-[12px] text-muted"><Pin size={13} />{pin.title}</p>
                <p className="mt-1 flex items-center gap-2 text-[13px] text-bad">باز نشد.<button type="button" className="btn-ghost min-h-8 px-2 text-[13px]" onClick={() => setTries((n) => n + 1)}>دوباره</button></p>
            </div>
        );
    }
    return (
        <Link href={route('reports.show', pin.ref)} className="block rounded-xl border border-line px-3 py-2 hover:border-brand-200">
            <p className="flex items-center gap-1 text-[12px] text-muted"><Pin size={13} />{pin.title}</p>
            {data === null && <div className="mt-2 space-y-1.5" aria-busy="true"><div className="skeleton h-6 w-1/2" />{pin.display === 'chart' && <div className="skeleton h-20" />}</div>}
            {data && (
                <>
                    <p className="text-lg font-bold">{valueOf(data.headline.kind, data.headline.value)} <span className="text-[12px] font-normal text-muted">{data.headline.label}</span></p>
                    {pin.display === 'chart' && <div className="mt-2"><ReportChart series={data.series} kind={data.chart === 'none' ? 'bar' : data.chart} measure={data.headline} small /></div>}
                </>
            )}
        </Link>
    );
}

/** «گزارش‌های من» on «خانه»: the person's pinned reports, each tile loading its own figure. */
export function PinsWidget({ data }: { data: { pins: PinView[] } }) {
    return <div className="grid gap-3 p-4 sm:grid-cols-2 sm:px-5 lg:grid-cols-4">{data.pins.map((p) => <PinTile key={p.id} pin={p} />)}</div>;
}

/** Re-open the current page with a query (filters), keeping scroll. */
export const reload = (url: string, query: Record<string, string>) => router.get(url, query, { preserveScroll: true });
