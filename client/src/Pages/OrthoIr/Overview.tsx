/**
 * «ارتو» → نمای کلی (decisions/0032): the numbers Ortho.ir records for the doctor or clinic and
 * its verified reviews. Read-only, real numbers only: a number Ortho.ir does not record is not shown.
 */
import { Card, EmptyState } from '@/Components/ui';
import OrthoIrShell, { type OrthoIrFrame } from '@/Components/OrthoIrShell';
import { faDate, faNum } from '@/lib/format';
import { Star } from '@/lib/icons';

/** Ortho.ir's `GET /stats` (its contract): months are UTC calendar months; the average comes from verified reviews only. */
interface Stats { profileViews: number | null; bookingsByMonth: Array<{ month: string; bookings: number; completed: number; cancelled: number }>; reviews: { count: number; average: number | null } }
interface Review { id: string; rating: number; comment: string | null; patientFirstName: string; reply: string | null; submittedAt: string }

export default function OrthoIrOverview({ ortho, stats, reviews }: { ortho: OrthoIrFrame; stats?: Stats; reviews?: Review[] }) {
    const months = stats?.bookingsByMonth ?? [];
    const max = Math.max(1, ...months.map((m) => m.bookings));
    return (
        <OrthoIrShell ortho={ortho} title="ارتو">
            <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
                <div className="grid content-start gap-5">
                    <div className="grid grid-cols-2 gap-3">
                        {typeof stats?.profileViews === 'number' && <Tile label="بازدید صفحه" value={faNum(stats.profileViews)} />}
                        {typeof stats?.reviews.average === 'number' && <Tile label="امتیاز" value={faNum(stats.reviews.average)} />}
                        <Tile label="نظرهای تأییدشده" value={faNum(stats?.reviews.count ?? reviews?.length ?? 0)} />
                    </div>
                    <Card title="نوبت‌های ارتو در هر ماه">
                        {months.length === 0 ? <p className="text-muted">هنوز نوبتی ثبت نشده است.</p> : (
                            <ul className="grid gap-2">
                                {months.map((m) => (
                                    <li key={m.month} className="grid grid-cols-[5rem_1fr_3rem] items-center gap-2 text-[13px]">
                                        <span className="ltr text-muted">{m.month}</span>
                                        <span className="h-2 rounded-full bg-brand-600" style={{ width: `${(m.bookings / max) * 100}%` }} />
                                        <span className="text-end">{faNum(m.bookings)}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Card>
                </div>
                <Card title="نظرهای بیماران" padded={!reviews?.length}>
                    {!reviews?.length ? <EmptyState title="هنوز نظری نیامده است">بیمارانی که ویزیت‌شان در ارتو «انجام‌شده» ثبت شود، دعوت به نظر دادن می‌گیرند.</EmptyState> : (
                        <ul className="divide-y divide-line">
                            {reviews.map((r) => (
                                <li key={r.id} className="px-4 py-3 sm:px-5">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="flex items-center gap-0.5 text-warn" aria-label={`${r.rating} از ۵`}>{Array.from({ length: 5 }, (_, i) => <Star key={i} size={15} className={i < r.rating ? 'fill-current' : 'opacity-30'} />)}</span>
                                        <span className="text-[12px] text-faint">{faDate(r.submittedAt)}</span>
                                    </div>
                                    {r.comment && <p className="mt-1">{r.comment}</p>}
                                    {r.patientFirstName && <p className="mt-1 text-[12px] text-muted">{r.patientFirstName}</p>}
                                    {r.reply && <p className="mt-2 rounded-xl bg-canvas px-3 py-2 text-[13px] text-muted">پاسخ شما: {r.reply}</p>}
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>
            </div>
        </OrthoIrShell>
    );
}

function Tile({ label, value }: { label: string; value: string }) {
    return (
        <div className="card p-4">
            <p className="text-[12px] text-muted">{label}</p>
            <p className="mt-1 text-xl font-bold">{value}</p>
        </div>
    );
}
