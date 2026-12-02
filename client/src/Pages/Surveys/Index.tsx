/**
 * «نظرسنجی و معرفی» (decisions/0112): the last 90 days of surveys after visits (average, answers with
 * comments) and the friends patients introduced through their referral link.
 */
import { Link } from '@inertiajs/react';
import { Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faNum } from '@/lib/format';
import { Star } from '@/lib/icons';

interface Answer { id: number; patient_id: number; name: string; score: number; comment: string | null; answered_at: string }
interface Props { sent: number; answered: number; average: number | null; referrals: { leads: number; won: number }; latest: Answer[] }

export default function Surveys({ sent, answered, average, referrals, latest }: Props) {
    const stat = (label: string, value: string) => <div className="card p-4"><p className="text-[12px] text-muted">{label}</p><p className="mt-1 text-xl font-bold">{value}</p></div>;
    return (
        <AppLayout title="نظرسنجی و معرفی">
            <PageHeader title="نظرسنجی و معرفی" subtitle="۹۰ روز گذشته. زمان‌بندی در «قوانین مطب»، متن پیام در «تنظیمات ← اعلان‌ها»." />
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {stat('میانگین امتیاز', average === null ? '—' : `${faNum(average)} از ۵`)}
                {stat('پاسخ داده‌اند', `${faNum(answered)} از ${faNum(sent)}`)}
                {stat('دوستان معرفی‌شده', faNum(referrals.leads))}
                {stat('معرفی‌شده‌هایی که بیمار شدند', faNum(referrals.won))}
            </div>
            <Card title="آخرین نظرها" padded={false}>
                {!latest.length ? <EmptyState title="هنوز پاسخی نیامده است" /> : (
                    <ul className="divide-y divide-line">
                        {latest.map((a) => (
                            <li key={a.id} className="grid gap-1 px-4 py-3">
                                <div className="flex flex-wrap items-center gap-2">
                                    <Link href={route('patients.show', a.patient_id)} className="font-medium hover:underline">{a.name}</Link>
                                    <span className="flex items-center gap-0.5" aria-label={`${a.score} از ۵`}>{[1, 2, 3, 4, 5].map((n) => <Star key={n} size={14} className={n <= a.score ? 'fill-warn text-warn' : 'text-faint'} />)}</span>
                                    <span className="text-[12px] text-faint">{faDate(a.answered_at)}</span>
                                </div>
                                {a.comment && <p className="text-[13px] text-muted">{a.comment}</p>}
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
        </AppLayout>
    );
}
