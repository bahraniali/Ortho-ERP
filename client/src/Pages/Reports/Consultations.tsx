/**
 * «گزارش مشاوره‌ها» (decisions/0236, owner's ask 2026-11-03): how the window's consultations went: the funnel,
 * why sales were lost with the revenue of real offers each reason lost, the same by source, treatment, doctor
 * and follow-up owner, the days to the consultation and to the decision, and the deferred returns ahead.
 * Every figure is the server's (domain/reports/consultations.ts); a dash means nothing to count.
 */
import { Link, router } from '@inertiajs/react';
import { Card, ChoiceCards, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDay, faDayShort, faNum, money } from '@/lib/format';

type Kind = 'all' | 'new' | 'former';
interface Counts { leads: number; consulted: number; won: number; deferred: number; lost: number; rate: number | null }
interface GroupRow extends Counts { key: string; label: string }
interface ReasonRow { code: string; label: string; count: number; share: number; lost_revenue: number }
interface Report {
    funnel: Counts & { open: number };
    reasons: { lost: ReasonRow[]; deferred: ReasonRow[] };
    by: { source: GroupRow[]; treatment: GroupRow[]; doctor: GroupRow[]; owner: GroupRow[] };
    timing: { to_consultation: number | null; to_decision: number | null };
    deferred: { upcoming: Array<{ id: number; name: string; return_on: string; reason: string | null; interest: string | null }>; returned: number; returned_won: number };
}

const WINDOW_LABELS: Record<number, string> = { 30: '۳۰ روز', 90: '۹۰ روز', 365: 'یک سال' };
const pct = (v: number | null) => (v === null ? '—' : `${faNum(v)}٪`);
const days = (v: number | null) => (v === null ? '—' : `${faNum(v)} روز`);
const th = 'px-4 py-2 font-normal';
const td = 'px-4 py-2';

export default function Consultations({ report, days: window, kind, windows, kinds, from, to }: { report: Report; days: number; kind: Kind; windows: number[]; kinds: Record<Kind, string>; from: string; to: string }) {
    const go = (next: { days?: number; kind?: Kind }) => router.get(route('reports.consultations'), { days: next.days ?? window, kind: next.kind ?? kind }, { preserveScroll: true, preserveState: true });
    const f = report.funnel;
    const steps: Array<[string, number]> = [['مشاورهٔ تازه', f.leads], ['به مشاوره رسید', f.consulted], ['شروع درمان', f.won], ['درمان در آینده', f.deferred], ['انصراف', f.lost], ['هنوز باز', f.open]];
    return (
        <AppLayout title="گزارش مشاوره‌ها">
            <PageHeader
                title="گزارش مشاوره‌ها"
                subtitle={`مشاوره‌هایی که از ${faDayShort(from)} تا ${faDayShort(to)} باز شدند، با آنچه بعداً برایشان پیش آمد.`}
                actions={<Link href={route('leads.index')} className="btn-ghost">بورد مشاوره‌ها</Link>}
            />
            <div className="mb-4 flex flex-wrap gap-3">
                <div className="w-full max-w-sm"><ChoiceCards size="sm" columns={3} value={window} onChange={(d) => go({ days: d })} options={windows.map((w) => ({ value: w, label: WINDOW_LABELS[w] ?? faNum(w) }))} /></div>
                <div className="w-full max-w-sm"><ChoiceCards size="sm" columns={3} value={kind} onChange={(k) => go({ kind: k })} options={(Object.keys(kinds) as Kind[]).map((k) => ({ value: k, label: kinds[k] }))} /></div>
            </div>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {steps.map(([label, n]) => (
                    <div key={label} className="card p-4">
                        <p className="text-[12px] text-muted">{label}</p>
                        <p className="mt-1 text-xl font-bold">{faNum(n)}</p>
                        {label === 'شروع درمان' && <p className="mt-1 text-[12px] text-muted">تبدیل {pct(f.rate)}</p>}
                    </div>
                ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
                <ReasonCard title="دلایل انصراف" rows={report.reasons.lost} withRevenue />
                <ReasonCard title="دلایل درمان در آینده" rows={report.reasons.deferred} />
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <GroupCard title="به تفکیک راه آشنایی" rows={report.by.source} />
                <GroupCard title="به تفکیک درمان مورد نظر" rows={report.by.treatment} />
                <GroupCard title="به تفکیک پزشک مشاوره" rows={report.by.doctor} />
                <GroupCard title="به تفکیک مسئول پیگیری" rows={report.by.owner} />
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
                <Card title="زمان">
                    <dl className="grid gap-2 text-[14px]">
                        <div className="flex justify-between gap-2"><dt className="text-muted">از ثبت تا مشاوره</dt><dd>{days(report.timing.to_consultation)}</dd></div>
                        <div className="flex justify-between gap-2"><dt className="text-muted">از مشاوره تا تصمیم</dt><dd>{days(report.timing.to_decision)}</dd></div>
                    </dl>
                    <p className="mt-3 text-[12px] text-faint">میانگین روزها، فقط از مشاوره‌هایی که به آن مرحله رسیده‌اند.</p>
                </Card>
                <Card title="برگشت‌های ۳۰ روز آینده" className="lg:col-span-2" padded={false}>
                    {report.deferred.upcoming.length ? (
                        <ul className="divide-y divide-line">
                            {report.deferred.upcoming.map((l) => (
                                <li key={l.id}>
                                    <Link href={route('leads.show', l.id)} className="flex items-center justify-between gap-2 px-4 py-2.5 text-[13px] hover:bg-canvas">
                                        <span><span className="font-medium">{l.name}</span><span className="block text-[12px] text-muted">{[l.interest, l.reason].filter(Boolean).join(' · ')}</span></span>
                                        <span className="text-muted">{faDay(l.return_on)}</span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    ) : <p className="px-5 py-4 text-[13px] text-muted">در ۳۰ روز آینده برگشتی نیست.</p>}
                    <p className="border-t border-line px-4 py-3 text-[13px] text-muted">از {faNum(report.deferred.returned)} مشاورهٔ «درمان در آینده» که در روز برگشتشان برگشتند، {faNum(report.deferred.returned_won)} درمان را شروع کردند.</p>
                </Card>
            </div>
        </AppLayout>
    );
}

/** One outcome's reasons, most given first; withdrawals with the revenue of their real offers. */
function ReasonCard({ title, rows, withRevenue = false }: { title: string; rows: ReasonRow[]; withRevenue?: boolean }) {
    return (
        <Card title={title} padded={false}>
            {!rows.length ? <EmptyState title="در این مدت موردی نیست" /> : (
                <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                        <thead className="text-muted"><tr className="border-b border-line text-right"><th className={th}>دلیل</th><th className={th}>تعداد</th><th className={th}>سهم</th>{withRevenue && <th className={th}>درآمد از دست رفته</th>}</tr></thead>
                        <tbody className="divide-y divide-line">
                            {rows.map((r) => (
                                <tr key={r.code}>
                                    <td className={`${td} font-medium`}>{r.label}</td>
                                    <td className={td}>{faNum(r.count)}</td>
                                    <td className={td}>{pct(r.share)}</td>
                                    {withRevenue && <td className={td}>{r.lost_revenue ? money(r.lost_revenue) : '—'}</td>}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {withRevenue && <p className="border-t border-line px-4 py-3 text-[12px] text-faint">درآمد از دست رفته فقط از مبلغ پیشنهادهای درمانی است که داده شد و به درمان نرسید؛ هیچ عددی تخمینی نیست.</p>}
        </Card>
    );
}

/** One breakdown: how each group's consultations went. */
function GroupCard({ title, rows }: { title: string; rows: GroupRow[] }) {
    return (
        <Card title={title} padded={false}>
            {!rows.length ? <EmptyState title="در این مدت مشاوره‌ای باز نشده است" /> : (
                <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                        <thead className="text-muted"><tr className="border-b border-line text-right"><th className={th}></th><th className={th}>مشاوره</th><th className={th}>به مشاوره رسید</th><th className={th}>شروع</th><th className={th}>آینده</th><th className={th}>انصراف</th><th className={th}>تبدیل</th></tr></thead>
                        <tbody className="divide-y divide-line">
                            {rows.map((r) => (
                                <tr key={r.key}>
                                    <td className={`${td} font-medium`}>{r.label}</td>
                                    <td className={td}>{faNum(r.leads)}</td>
                                    <td className={td}>{faNum(r.consulted)}</td>
                                    <td className={td}>{faNum(r.won)}</td>
                                    <td className={td}>{faNum(r.deferred)}</td>
                                    <td className={td}>{faNum(r.lost)}</td>
                                    <td className={td}>{pct(r.rate)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </Card>
    );
}
