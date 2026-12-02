/**
 * «کار همکاران» (decisions/0302, owner's go 2026-11-09): for the manager, per person and per day or week, the calls
 * they made and how they went, the visits they booked and the follow-ups that ran late. Every figure is the server's
 * (domain/reports/staffActivity.ts), read from the clinic's own records; a dash means nothing to count.
 */
import { router } from '@inertiajs/react';
import { Card, ChoiceCards, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort, faNum } from '@/lib/format';

interface Cell { calls: number; reached: number; results: Record<string, number>; bookings: number; late_follow_ups: number }
interface Person { user_id: number; name: string; periods: Record<string, Cell>; total: Cell; late_now: number }
interface Report { by: 'day' | 'week'; periods: string[]; people: Person[]; result_labels: Record<string, string> }

const n = (v: number | undefined) => (v ? faNum(v) : '—');
const th = 'px-4 py-2 font-normal';

/** The call results of a cell, most frequent first, in words. */
const resultWords = (c: Cell, labels: Record<string, string>) =>
    Object.entries(c.results).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${labels[k] ?? k} ${faNum(v)}`).join('، ');

export default function Staff({ report, periods }: { report: Report; periods: Record<string, string> }) {
    const pick = (by: string) => router.get(route('reports.staff'), { by }, { preserveScroll: true, preserveState: true });
    const period = (p: string) => (report.by === 'week' ? `هفتهٔ ${faDayShort(p)}` : faDayShort(p));
    return (
        <AppLayout title="کار همکاران">
            <PageHeader title="کار همکاران" subtitle="تماس‌هایی که هر نفر گرفت و نتیجه‌شان، نوبت‌هایی که داد و پیگیری‌هایی که دیر شد؛ همه از ثبت‌های خود مطب." />
            <div className="mb-4 max-w-sm"><ChoiceCards size="sm" columns={2} value={report.by} onChange={pick} options={Object.entries(periods).map(([value, label]) => ({ value, label }))} /></div>
            {!report.people.length ? <Card><EmptyState title="در این مدت تماس، نوبت یا پیگیری دیرشده‌ای ثبت نشده است" /></Card> : (
                <div className="grid gap-4">
                    {report.people.map((p) => (
                        <Card key={p.user_id} title={p.name} padded={false} actions={<span className={`text-[13px] ${p.late_now ? 'text-bad' : 'text-muted'}`}>دیرشده الان: {faNum(p.late_now)}</span>}>
                            <div className="overflow-x-auto">
                                <table className="w-full text-[13px]">
                                    <thead className="text-muted"><tr className="border-b border-line text-right">
                                        <th className={th}>{report.by === 'week' ? 'هفته' : 'روز'}</th><th className={th}>تماس</th><th className={th}>رسید</th><th className={th}>نتیجه‌ها</th><th className={th}>نوبت داد</th><th className={th}>پیگیری دیرشده</th>
                                    </tr></thead>
                                    <tbody className="divide-y divide-line">
                                        {report.periods.filter((d) => p.periods[d]).map((d) => {
                                            const c = p.periods[d];
                                            return (
                                                <tr key={d}>
                                                    <td className="px-4 py-2">{period(d)}</td>
                                                    <td className="px-4 py-2">{n(c.calls)}</td>
                                                    <td className="px-4 py-2">{n(c.reached)}</td>
                                                    <td className="px-4 py-2 text-muted">{resultWords(c, report.result_labels) || '—'}</td>
                                                    <td className="px-4 py-2">{n(c.bookings)}</td>
                                                    <td className={`px-4 py-2 ${c.late_follow_ups ? 'text-bad' : ''}`}>{n(c.late_follow_ups)}</td>
                                                </tr>
                                            );
                                        })}
                                        <tr className="font-medium">
                                            <td className="px-4 py-2">جمع</td>
                                            <td className="px-4 py-2">{n(p.total.calls)}</td>
                                            <td className="px-4 py-2">{n(p.total.reached)}</td>
                                            <td className="px-4 py-2 text-muted">{resultWords(p.total, report.result_labels) || '—'}</td>
                                            <td className="px-4 py-2">{n(p.total.bookings)}</td>
                                            <td className="px-4 py-2">{n(p.total.late_follow_ups)}</td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>
                        </Card>
                    ))}
                </div>
            )}
        </AppLayout>
    );
}
