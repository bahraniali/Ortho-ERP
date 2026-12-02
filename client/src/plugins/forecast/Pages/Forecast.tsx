/**
 * «پیش‌بینی‌ها» (phase 10.3, decisions/0115): the real chair time of each visit type against its set
 * length (with a suggestion to apply), and when to buy each item at the pace it is really used.
 * Every figure is the server's; a type or item with too little history is not shown or suggested.
 */
import { Link, router } from '@inertiajs/react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort, faNum } from '@/lib/format';
import { ArrowRight } from '@/lib/icons';

interface Length { id: number; name: string; set: number; visits: number; median: number | null; suggested: number | null; doctors: Array<{ id: number; name: string; visits: number; median: number; suggested: number | null }> }
interface Buy { id: number; name: string; unit: string; supplier: string | null; per_day: number; on_hand: number; days_left: number; runs_out: string; order_by: string }

export default function Forecast({ lengths, buying, rules, canApply }: { lengths: Length[]; buying: Buy[]; rules: { lookback_days: number; min_visits: number; use_days: number }; canApply: boolean }) {
    const apply = (t: Length) => t.suggested && router.put(route('forecast.length', t.id), { minutes: t.suggested }, { preserveScroll: true });
    const min = (n: number | null) => (n === null ? '—' : `${faNum(n)} دقیقه`);
    return (
        <AppLayout title="پیش‌بینی‌ها">
            <PageHeader title="پیش‌بینی‌ها" subtitle="از گذشتهٔ همین مطب: مدت واقعی ویزیت‌ها و زمان خرید به اندازهٔ مصرف واقعی." actions={<Link href={route('kpis')} className="btn-ghost"><ArrowRight size={16} />عملکرد مطب</Link>} />
            <Card title="مدت واقعی ویزیت‌ها" className="mb-4" padded={false}>
                <p className="px-4 pt-3 text-[12px] text-muted">زمان روی یونیت (از نشستن تا رفتن)، میانهٔ {faNum(rules.lookback_days)} روز گذشته. پیشنهاد فقط با دست‌کم {faNum(rules.min_visits)} ویزیت.</p>
                {!lengths.length ? <EmptyState title="هنوز ویزیتی روی یونیت ثبت نشده است" /> : (
                    <ul className="divide-y divide-line">
                        {lengths.map((t) => (
                            <li key={t.id} className="px-4 py-3 text-[13px]">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium">{t.name}</span>
                                    <span className="text-muted">تنظیم‌شده {min(t.set)} · واقعی {min(t.median)} ({faNum(t.visits)} ویزیت)</span>
                                    {t.suggested && <Badge tone="warn">پیشنهاد: {min(t.suggested)}</Badge>}
                                    {t.suggested && canApply && <button type="button" className="btn-ghost text-[13px]" onClick={() => apply(t)}>ثبت</button>}
                                </div>
                                {t.doctors.length > 1 && (
                                    <p className="mt-1 text-[12px] text-muted">{t.doctors.map((d) => `${d.name}: ${faNum(d.median)} دقیقه (${faNum(d.visits)})`).join(' · ')}</p>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
            <Card title="زمان خرید بر اساس مصرف" padded={false}>
                <p className="px-4 pt-3 text-[12px] text-muted">میانگین مصرف روزانهٔ {faNum(rules.use_days)} روز گذشته؛ «سفارش تا» = روز تمام‌شدن منهای روزهای تحویل تأمین‌کننده. «فهرست خرید» انبار نوبت‌های گرفته‌شده را هم می‌شمارد.</p>
                {!buying.length ? <EmptyState title="هنوز مصرفی از انبار ثبت نشده است" /> : (
                    <ul className="divide-y divide-line">
                        {buying.map((b) => (
                            <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium">{b.name}{b.supplier && <span className="font-normal text-muted"> · {b.supplier}</span>}</p>
                                    <p className="text-muted">روزانه {faNum(b.per_day)} {b.unit} · موجود {faNum(b.on_hand)} · {faNum(b.days_left)} روز دیگر تمام می‌شود ({faDayShort(b.runs_out)})</p>
                                </div>
                                <span className="font-semibold">سفارش تا {faDayShort(b.order_by)}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
        </AppLayout>
    );
}
