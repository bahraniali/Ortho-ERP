/**
 * «گزارش‌ساز» (decisions/0345): pick a list the person may read, its filters, up to two groupings (a day by week
 * or month too), what to count or add up and a chart, see the result, and save it with a name, for oneself or
 * shared with the clinic. The server checks the definition against the list as it is now
 * (domain/reports/definition.ts) on «نمایش», on save and on every later read; this page only gathers it.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useMemo, useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { GroupTable, ReportChart, type DatasetShape, type ReportResult } from '@/Components/rare/reportView';
import { Card, EmptyState, Field, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';

type Measure = { fn: 'count' } | { fn: 'sum'; column: string };
interface Definition { dataset: string; filters: Record<string, string>; period: { filter: string; preset: string } | null; group_by: string[]; measures: Measure[]; chart: string }
interface Props {
    datasets: DatasetShape[];
    start: Partial<Definition> | null;
    saved: { id: number; name: string; shared: boolean; broken: string | null } | null;
    result: ReportResult | null;
    problems: Record<string, string>;
    presets: Record<string, string>;
    charts: Record<string, string>;
    buckets: Record<string, string>;
    limits: { groups: number; measures: number };
}

const measureKey = (m: Measure) => (m.fn === 'count' ? 'count' : `sum:${m.column}`);
const measureOf = (key: string): Measure => (key === 'count' ? { fn: 'count' } : { fn: 'sum', column: key.slice(4) });

/** A definition to start from: the one given, else the first list counted with no grouping. */
function initial(datasets: DatasetShape[], start: Partial<Definition> | null): Definition {
    const dataset = datasets.find((d) => d.key === start?.dataset) ?? datasets[0];
    return {
        dataset: dataset?.key ?? '',
        filters: start?.filters ?? {},
        period: start?.period ?? null,
        group_by: start?.group_by ?? [],
        measures: start?.measures?.length ? start.measures : [{ fn: 'count' }],
        chart: start?.chart ?? 'bar',
    };
}

export default function Builder({ datasets, start, saved, result, problems, presets, charts, buckets, limits }: Props) {
    const [def, setDef] = useState<Definition>(() => initial(datasets, start));
    const form = useForm({ name: saved?.name ?? '', shared: saved?.shared ?? false });
    const dataset = datasets.find((d) => d.key === def.dataset);
    const change = (patch: Partial<Definition>) => setDef((d) => ({ ...d, ...patch }));

    const groupOptions = useMemo(() => (dataset?.columns ?? []).filter((c) => c.groupable).flatMap((c) =>
        c.kind === 'date' || c.kind === 'datetime'
            ? [[c.key, `${c.label} (روز)`], ...Object.entries(buckets).map(([b, l]) => [`${c.key}:${b}`, `${c.label} (${l})`])]
            : [[c.key, c.label]]), [dataset, buckets]);
    const measureOptions = useMemo(() => [['count', 'تعداد ردیف‌ها'], ...(dataset?.columns ?? []).filter((c) => c.summable).map((c) => [`sum:${c.key}`, `جمع ${c.label}`])], [dataset]);

    const pickDataset = (key: string) => change({ dataset: key, filters: {}, period: null, group_by: [], measures: [{ fn: 'count' }] });
    const setFilter = (k: string, v: string) => change({ filters: Object.fromEntries(Object.entries({ ...def.filters, [k]: v }).filter(([, x]) => x !== '')) });
    const setGroup = (i: number, v: string) => change({ group_by: [...def.group_by.slice(0, i), v, ...def.group_by.slice(i + 1)].filter(Boolean) });
    const toggleMeasure = (key: string, on: boolean) => {
        const keys = def.measures.map(measureKey).filter((k) => k !== key);
        change({ measures: (on ? [...keys, key] : keys).slice(0, limits.measures).map(measureOf) });
    };
    const setRange = (key: string, choice: string) => {
        const filters = { ...def.filters };
        delete filters[`${key}_from`];
        delete filters[`${key}_to`];
        const others = def.period?.filter === key ? null : def.period;
        change({ filters, period: choice && choice !== 'custom' ? { filter: key, preset: choice } : others });
        setCustom((c) => ({ ...c, [key]: choice === 'custom' }));
    };
    const [custom, setCustom] = useState<Record<string, boolean>>(() => Object.fromEntries((dataset?.filters ?? []).filter((f) => f.kind === 'date_range').map((f) => [f.key, !!(def.filters[`${f.key}_from`] || def.filters[`${f.key}_to`])])));

    const show = () => router.get(route('reports.builder'), { d: JSON.stringify(def), ...(saved ? { id: String(saved.id) } : {}) }, { preserveState: true, preserveScroll: true });
    const save = () => {
        form.transform((data) => ({ ...data, definition: def }));
        if (saved) form.put(route('reports.update', saved.id));
        else form.post(route('reports.store'));
    };
    const errors = { ...problems, ...(form.errors as Record<string, string>) };

    if (!datasets.length) return <AppLayout title="گزارش‌ساز"><PageHeader title="گزارش‌ساز" /><Card><EmptyState title="فهرستی نیست که بشود از آن گزارش ساخت" /></Card></AppLayout>;
    return (
        <AppLayout title="گزارش‌ساز">
            <PageHeader title={saved ? `ویرایش «${saved.name}»` : 'گزارش‌ساز'} subtitle="یکی از فهرست‌های مطب را بشمارید یا جمع بزنید؛ همان ردیف‌هایی که خود فهرست نشان می‌دهد." actions={<Link href={route('reports.index')} className="btn-ghost">همهٔ گزارش‌ها</Link>} />
            {saved?.broken && <p className="mb-4 rounded-xl border border-peach-ink/20 bg-peach px-4 py-2 text-[13px] text-peach-ink">این گزارش دیگر با فهرستش جور نیست: {saved.broken}</p>}
            <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
                <Card title="تعریف گزارش">
                    <div className="grid gap-3">
                        <Field label="فهرست" error={errors.dataset}>
                            <select className="input" value={def.dataset} onChange={(e) => pickDataset(e.target.value)}>
                                {datasets.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                            </select>
                        </Field>
                        {dataset?.filters.map((f) => {
                            if (f.kind === 'date_range') {
                                const choice = def.period?.filter === f.key ? def.period.preset : custom[f.key] ? 'custom' : '';
                                return (
                                    <Field key={f.key} label={f.label} error={errors.period}>
                                        <select className="input" value={choice} onChange={(e) => setRange(f.key, e.target.value)}>
                                            <option value="">بدون محدودیت</option>
                                            {Object.entries(presets).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                                            <option value="custom">روزهای مشخص</option>
                                        </select>
                                        {choice === 'custom' && (
                                            <div className="mt-2 grid gap-2">
                                                <JalaliDateInput optional value={def.filters[`${f.key}_from`] ?? ''} onChange={(v) => setFilter(`${f.key}_from`, v ?? '')} />
                                                <JalaliDateInput optional value={def.filters[`${f.key}_to`] ?? ''} onChange={(v) => setFilter(`${f.key}_to`, v ?? '')} />
                                            </div>
                                        )}
                                    </Field>
                                );
                            }
                            if (f.kind === 'bool') return <Toggle key={f.key} checked={def.filters[f.key] === '1'} onChange={(on) => setFilter(f.key, on ? '1' : '')} label={f.label} />;
                            if (f.kind === 'date') return <Field key={f.key} label={f.label}><JalaliDateInput optional value={def.filters[f.key] ?? ''} onChange={(v) => setFilter(f.key, v ?? '')} /></Field>;
                            if (f.kind === 'text') return <Field key={f.key} label={f.label}><input className="input" value={def.filters[f.key] ?? ''} onChange={(e) => setFilter(f.key, e.target.value)} /></Field>;
                            const options = f.kind === 'staff' ? dataset.staff.map((s) => [String(s.id), s.name] as const) : Object.entries(f.options ?? {});
                            return (
                                <Field key={f.key} label={f.label}>
                                    <select className="input" value={def.filters[f.key] ?? ''} onChange={(e) => setFilter(f.key, e.target.value)}>
                                        <option value="">همه</option>
                                        {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                                    </select>
                                </Field>
                            );
                        })}
                        {errors.filters && <p className="text-[12px] text-bad" role="alert">{errors.filters}</p>}
                        {Array.from({ length: limits.groups }, (_, i) => (
                            <Field key={i} label={i === 0 ? 'به تفکیک' : 'و بعد به تفکیک'} error={i === 0 ? errors.group_by : undefined}>
                                <select className="input" value={def.group_by[i] ?? ''} disabled={i > def.group_by.length} onChange={(e) => setGroup(i, e.target.value)}>
                                    <option value="">{i === 0 ? 'بدون تفکیک (فقط جمع کل)' : 'هیچ'}</option>
                                    {groupOptions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                                </select>
                            </Field>
                        ))}
                        <Field label={`چه چیزی (تا ${faNum(limits.measures)} مورد)`} error={errors.measures}>
                            <div className="grid gap-1.5">
                                {measureOptions.map(([k, l]) => (
                                    <label key={k} className="flex items-center gap-2 text-[14px]">
                                        <input type="checkbox" checked={def.measures.some((m) => measureKey(m) === k)} onChange={(e) => toggleMeasure(k, e.target.checked)} />{l}
                                    </label>
                                ))}
                            </div>
                        </Field>
                        <Field label="نمودار">
                            <select className="input" value={def.chart} onChange={(e) => change({ chart: e.target.value })}>
                                {Object.entries(charts).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                            </select>
                        </Field>
                        <button type="button" className="btn-secondary" onClick={show}>نمایش</button>
                    </div>
                </Card>
                <div className="grid content-start gap-4">
                    {!result ? <Card><EmptyState title="تعریف را کامل کنید و «نمایش» را بزنید" /></Card> : (
                        <>
                            <p className="text-[12px] text-muted">{result.filters.described.join(' · ') || 'بدون فیلتر'} · {faNum(result.count)} ردیف از «{result.dataset.label}»</p>
                            {result.chart !== 'none' && result.series.length > 0 && <Card><ReportChart series={result.series} kind={result.chart} measure={result.measures[0]} /></Card>}
                            <Card title="نتیجه" padded={false}><GroupTable result={result} /></Card>
                        </>
                    )}
                    <Card title="ذخیره">
                        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                            <Field label="نام گزارش" error={errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} placeholder="مثلاً: نوبت‌های لغوشده به تفکیک پزشک" /></Field>
                            <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>{saved ? 'ذخیرهٔ تغییرات' : 'ذخیره'}</button>
                            <div className="sm:col-span-2"><Toggle checked={form.data.shared} onChange={(v) => form.setData('shared', v)} label="برای همهٔ همکاران (هر کس فقط اگر به این فهرست دسترسی داشته باشد می‌بیند)" /></div>
                        </div>
                    </Card>
                </div>
            </div>
        </AppLayout>
    );
}
