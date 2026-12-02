/**
 * «عملکرد مطب» (phase 10.1, decisions/0113): five numbers for the chosen window beside the same
 * window just before, and per doctor. Every figure is the server's; a dash means nothing to count.
 * The tiles and tables are shared with the manager's dashboard (Components/rare/reports.tsx, decisions/0239).
 */
import { Link, router, usePage } from '@inertiajs/react';
import { DoctorsTable, FunnelTable, KpiTiles, type Funnel, type KpiSet } from '@/Components/rare/reports';
import { Card, ChoiceCards, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort, faNum } from '@/lib/format';
import type { SharedProps } from '@/types';

const WINDOW_LABELS: Record<number, string> = { 30: '۳۰ روز', 90: '۹۰ روز', 365: 'یک سال' };

export default function Kpis({ kpis, funnel, windows }: { kpis: { days: number; current: KpiSet; previous: KpiSet }; funnel: Funnel; windows: number[] }) {
    const { current: c, previous: p } = kpis;
    // «کار همکاران» (decisions/0302) is for whoever oversees the team's tasks.
    const oversees = !!usePage<SharedProps>().props.auth?.permissions.includes('tasks.oversee');
    const pick = (days: number) => router.get(route('kpis'), { days }, { preserveScroll: true, preserveState: true });
    return (
        <AppLayout title="عملکرد مطب">
            <PageHeader
                title="عملکرد مطب"
                subtitle={`از ${faDayShort(c.from)} تا ${faDayShort(c.to)}، کنار همین مدت پیش از آن. همه از ثبت‌های خود مطب.`}
                actions={<><Link href={route('reports.index')} className="btn-ghost">همهٔ گزارش‌ها</Link><Link href={route('reports.consultations')} className="btn-ghost">گزارش مشاوره‌ها</Link><Link href={route('forecast')} className="btn-ghost">پیش‌بینی‌ها</Link>{oversees && <Link href={route('reports.staff')} className="btn-ghost">کار همکاران</Link>}</>}
            />
            <div className="mb-4 max-w-sm"><ChoiceCards size="sm" columns={3} value={kpis.days} onChange={pick} options={windows.map((w) => ({ value: w, label: WINDOW_LABELS[w] ?? faNum(w) }))} /></div>
            <div className="mb-4"><KpiTiles c={c} p={p} /></div>
            <Card title="به تفکیک پزشک" padded={false}>
                <DoctorsTable doctors={c.doctors} />
            </Card>
            <Card title="از متقاضی تا درمان" className="mt-4" padded={false}>
                <FunnelTable funnel={funnel} />
            </Card>
        </AppLayout>
    );
}
