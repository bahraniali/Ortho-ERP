/**
 * One report of «گزارش‌ها» (decisions/0345): its filters (drawn from the dataset's own), a simple chart, the
 * grouped table with its total, the rows behind it, «خروجی اکسل» (the same filters, the grouped sheet and the
 * rows) and print, and «سنجاق به خانه». Every figure is the server's (domain/reports/run.ts).
 */
import { Link, router, usePage } from '@inertiajs/react';
import { useState } from 'react';
import { FilterForm, GroupTable, ReportChart, RowsTable, reload, type DatasetShape, type ReportResult } from '@/Components/rare/reportView';
import { Badge, Card, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import { Download, Pencil, Pin, Printer } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Report { ref: string; title: string; description: string; source: 'ready' | 'saved'; saved: { id: number; shared: boolean; mine: boolean } | null }

/** The page's current query (the filters the person chose), for the Excel link. */
const currentQuery = () => Object.fromEntries(new URLSearchParams(window.location.search));

export default function Show({ report, result, dataset, presets, pin_id, pin_displays }: { report: Report; result: ReportResult; dataset: DatasetShape; presets: Record<string, string>; pin_id: number | null; pin_displays: Record<string, string> }) {
    const { auth } = usePage<SharedProps>().props;
    const canExport = !!auth?.permissions.includes('data.export');
    const [display, setDisplay] = useState('figure');
    const pin = () => router.post(route('dashboard.pins.store'), { report: report.ref, display }, { preserveScroll: true });
    const unpin = () => pin_id && router.delete(route('dashboard.pins.destroy', pin_id), { preserveScroll: true });
    const hasRows = result.rows.cells.length > 0;
    return (
        <AppLayout title={report.title}>
            <PageHeader
                title={report.title}
                subtitle={report.description}
                actions={
                    <div className="flex flex-wrap items-center gap-2 print:hidden">
                        <Link href={route('reports.index')} className="btn-ghost">همهٔ گزارش‌ها</Link>
                        {report.saved?.mine && <Link href={route('reports.builder', { id: report.saved.id })} className="btn-ghost"><Pencil size={16} />ویرایش</Link>}
                        <button type="button" className="btn-ghost" onClick={() => window.print()}><Printer size={16} />چاپ</button>
                        {canExport && <a href={route('reports.excel', { report: report.ref, ...currentQuery() })} className="btn-secondary" download><Download size={16} />خروجی اکسل</a>}
                    </div>
                }
            />
            <Card padded={false} className="mb-4">
                <FilterForm dataset={dataset} result={result} presets={presets} onApply={(q) => reload(route('reports.show', report.ref), q)} />
                <p className="border-t border-line px-4 py-2 text-[12px] text-muted sm:px-5">
                    {result.filters.described.join(' · ') || 'بدون فیلتر'} · {faNum(result.count)} ردیف از «{result.dataset.label}»{result.filters.own && ' · فقط بیماران و کار شما'}
                    {result.truncated && <Badge tone="warn">فقط بخشی از ردیف‌ها خوانده شد؛ بازه را کوتاه‌تر کنید</Badge>}
                </p>
            </Card>
            {result.chart !== 'none' && result.series.length > 0 && (
                <Card title={`${result.measures[0].label} به تفکیک ${result.group_columns[0]?.label ?? ''}`} className="mb-4">
                    <ReportChart series={result.series} kind={result.chart} measure={result.measures[0]} />
                </Card>
            )}
            <Card title="خلاصه" padded={false} className="mb-4"><GroupTable result={result} /></Card>
            {hasRows && (
                <Card title="ردیف‌ها" padded={false} className="mb-4 print:break-before-page"><RowsTable result={result} /></Card>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
                {pin_id && <button type="button" className="btn-ghost text-[13px]" onClick={unpin}>برداشتن از خانه</button>}
                <select className="input w-auto" value={display} onChange={(e) => setDisplay(e.target.value)} aria-label="نمایش روی خانه">
                    {Object.entries(pin_displays).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                <button type="button" className="btn-secondary" onClick={pin}><Pin size={16} />{pin_id ? 'تغییر نمایش روی خانه' : 'سنجاق به خانه'}</button>
            </div>
        </AppLayout>
    );
}
