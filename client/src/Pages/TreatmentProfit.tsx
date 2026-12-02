/**
 * «سود هر درمان» (phase 7.8, decisions/0100): each treatment's billed and collected amounts, what its
 * signed sessions took from stock, what dental labs charged (decisions/0203), and billed minus both. The doctor's earning is settled per
 * period (decisions/0081) and is not taken off here. Every figure comes from the server.
 */
import { Link, router } from '@inertiajs/react';
import ExportButton from '@/Components/ExportButton';
import { Card, ChoiceCards, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort, money } from '@/lib/format';
import { ArrowRight } from '@/lib/icons';

interface Row { id: number; patient: { id: number; name: string }; service: string; doctor: string | null; status: string; started_at: string; billed: number; collected: number; materials: number; lab: number; margin: number }

export default function TreatmentProfit({ treatments, statuses, status }: { treatments: Row[]; statuses: Record<string, string>; status: string }) {
    const pick = (v: string) => router.get(route('earnings.treatments'), v ? { status: v } : {}, { preserveScroll: true, preserveState: true });
    return (
        <AppLayout title="سود هر درمان">
            <PageHeader
                title="سود هر درمان"
                subtitle="صورت‌حساب هر درمان منهای هزینهٔ موادی که جلسه‌های امضاشده‌اش از انبار برداشته‌اند و هزینهٔ لابراتوار. سهم پزشک دوره‌ای تسویه می‌شود و اینجا کم نشده است."
                actions={<Link href={route('earnings.index')} className="btn-ghost"><ArrowRight size={16} />کارکرد پزشکان</Link>}
            />
            <div className="mb-4 max-w-xl"><ChoiceCards size="sm" columns={4} value={status} onChange={pick} options={[{ value: '', label: 'همه' }, ...Object.entries(statuses).map(([value, label]) => ({ value, label }))]} /></div>
            {!treatments.length ? <EmptyState title="درمانی نیست">با شروع درمان بیماران، اینجا پر می‌شود.</EmptyState> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {treatments.map((t) => (
                            <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium"><Link href={route('patients.show', t.patient.id)} className="hover:text-brand-700">{t.patient.name}</Link> · {t.service}</p>
                                    <p className="text-muted">{t.doctor ?? 'بدون پزشک'} · {statuses[t.status] ?? t.status} · از {faDayShort(t.started_at.slice(0, 10))}</p>
                                    <p className="text-muted">صورت‌حساب {money(t.billed)} · دریافتی {money(t.collected)} · مواد {money(t.materials)}{t.lab ? ` · لابراتوار ${money(t.lab)}` : ''}</p>
                                </div>
                                <span className={`font-semibold ${t.margin < 0 ? 'text-bad' : ''}`}>{money(t.margin)}</span>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
            <ExportButton dataset="treatments" filters={{ status }} />
        </AppLayout>
    );
}
