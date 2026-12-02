import { useEffect, useState } from 'react';
import { Badge, Card, EmptyState, PageHeader } from '@/Components/ui';
import { faDay, faNum, faTime } from '@/lib/format';
import type { OfflineBoard, OfflineRow } from '@/lib/offline/today';
import { readCopy, type OpenedCopy } from '@/lib/offline/vault';

/** Clock time (Tehran) of an ISO instant; a plain «HH:MM» (an appointment's start) passes through. */
const clock = (at: string | number) => faTime(typeof at === 'string' && /^\d\d:\d\d/.test(at)
    ? at.slice(0, 5)
    : new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' }));

/**
 * «امروز» without internet (decisions/0349, owner's decision 2026-11-15): the service worker draws this shell when
 * the network is down, and it reads the board from the copy the device kept, encrypted, the last time «امروز» opened
 * online. Read-only: no links and no buttons, because nothing can be checked or booked offline (a booking made
 * here could double-book a time someone else took meanwhile). Reloads by itself when the network comes back.
 */
export default function OfflineToday() {
    const [copy, setCopy] = useState<OpenedCopy<OfflineBoard> | null | undefined>(undefined);
    useEffect(() => {
        void readCopy<OfflineBoard>().then(setCopy);
        const back = () => window.location.reload();
        window.addEventListener('online', back);
        return () => window.removeEventListener('online', back);
    }, []);
    if (copy === undefined) return null;
    const board = copy?.board;
    return (
        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
            <div role="status" className="mb-5 rounded-xl bg-sun px-4 py-3 font-semibold text-sun-ink">
                بدون اینترنت — {copy ? `آخرین به‌روزرسانی ساعت ${clock(copy.savedAt)}` : 'نسخه‌ای از امروز روی این دستگاه نیست'}
                <p className="mt-1 text-[13px] font-normal">فقط خواندنی است؛ پذیرش و نوبت‌دهی با وصل شدن اینترنت ممکن می‌شود.</p>
            </div>
            {!board ? (
                <EmptyState title="برای دیدن امروز بدون اینترنت، یک بار وقتی اینترنت هست صفحهٔ «امروز» را باز کنید." />
            ) : (
                <>
                    <PageHeader title="امروز" subtitle={`${faDay(board.day)}، ${faNum(board.inClinic.length)} نفر در مطب، ${faNum(board.expected.length)} نفر در راه`} />
                    <div className="grid gap-5 lg:grid-cols-5">
                        {board.units.length > 0 && (
                            <Card title="یونیت‌ها" className="lg:col-span-5">
                                <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3">
                                    {board.units.map((u, i) => (
                                        <li key={i} className={`rounded-xl border px-3 py-2 ${u.patient ? 'border-brand-100 bg-brand-50' : 'border-line'}`}>
                                            <p className="text-[12px] text-muted">{u.name}</p>
                                            {u.patient ? <p className="truncate font-medium">{u.patient}</p> : <p className="text-faint">خالی</p>}
                                        </li>
                                    ))}
                                </ul>
                            </Card>
                        )}
                        <Rows title="صف پزشک" rows={board.queue} empty="کسی منتظر پزشک نبود." span="lg:col-span-5" />
                        <Rows title="در مطب" rows={board.inClinic} empty="کسی در مطب نبود." span="lg:col-span-3" />
                        <Rows title="در راه" rows={board.expected} empty="نوبت دیگری برای امروز نمانده بود." span="lg:col-span-2" />
                        {board.left.length > 0 && <Rows title="رفته‌ها" rows={board.left} empty="" span="lg:col-span-5" />}
                    </div>
                </>
            )}
        </main>
    );
}

/** One card of the board: time, name, unit and doctor, status and the appointment's note, nothing to tap. */
function Rows({ title, rows, empty, span }: { title: string; rows: OfflineRow[]; empty: string; span: string }) {
    return (
        <Card title={rows.length ? `${title} (${faNum(rows.length)})` : title} className={span} padded={false}>
            {rows.length ? (
                <ul className="divide-y divide-line">
                    {rows.map((r, i) => (
                        <li key={i} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                            <span className="ltr w-12 shrink-0 text-center font-semibold">{clock(r.at)}</span>
                            <div className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium">{r.patient}</span>
                                    {r.flag && <Badge tone={r.flag === 'اورژانس' ? 'bad' : 'warn'}>{r.flag}</Badge>}
                                    {r.unit && <Badge tone="brand">{r.unit}</Badge>}
                                </span>
                                {(r.detail || r.doctor) && <p className="text-[12px] text-muted">{[r.detail, r.doctor].filter(Boolean).join('، ')}</p>}
                                {r.note && <p className="whitespace-pre-wrap text-[12px] text-ink">{r.note}</p>}
                            </div>
                            <span className="shrink-0 text-[13px] text-muted">{r.status}</span>
                        </li>
                    ))}
                </ul>
            ) : <EmptyState title={empty} />}
        </Card>
    );
}
