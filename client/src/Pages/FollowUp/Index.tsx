/**
 * «پیگیری بیماران» (decisions/0107): patients in treatment who have no visit booked, longest gap
 * first, «عقب‌افتاده» and «گم‌شده» by the clinic's days. The worker already asked behind patients to
 * book; the button asks again (once a day). «تماس» records how the call went (CallButton, decisions/0300). Below: retainer checks due in two weeks or overdue
 * (decisions/0108), marked on the record. The page only reads.
 * Since decisions/0320 it is one of the lists of «پیگیری‌ها» in «فضای کار» (Components/WorkspaceTabs). Since
 * decisions/0321 (owner's go 2026-11-13) a row books the visit itself («نوبت بده»): the list exists to get these
 * patients booked, so the booking is on the row, not two pages away.
 */
import { Link, router, usePage } from '@inertiajs/react';
import { useState } from 'react';
import BookingModal, { type BookingType } from '@/Components/BookingModal';
import CallButton from '@/Components/CallButton';
import { Card, ChoiceCards, EmptyState, PageHeader, StatusDot } from '@/Components/ui';
import WorkspaceTabs from '@/Components/WorkspaceTabs';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faNum } from '@/lib/format';
import { useBranch } from '@/lib/branches';
import { CalendarPlus, Send } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Due { plan_id: number; seq: number; months: number; due_on: string; patient_id: number; name: string; mobile: string | null }
interface Row { patient_id: number; name: string; mobile: string | null; treatment: string; last_visit: string | null; since: string; days: number; kind: 'behind' | 'lost'; no_shows: number }

export default function FollowUp({ patients, limits, retention, types }: { patients: Row[]; limits: { behind_days: number; lost_days: number }; retention: Due[]; types: BookingType[] }) {
    const [kind, setKind] = useState<'all' | 'behind' | 'lost'>('all');
    const { auth } = usePage<SharedProps>().props;
    const canBook = !!auth?.permissions.includes('appointments.manage');
    const [booking, setBooking] = useState<{ id: number; name: string } | null>(null);
    // Retainer checks follow orthodontics (decisions/0280).
    const ortho = useBranch('ortho');
    const shown = patients.filter((p) => kind === 'all' || p.kind === kind);
    const today = new Date().toISOString().slice(0, 10);
    const count = (k: Row['kind']) => patients.filter((p) => p.kind === k).length;
    return (
        <AppLayout title="پیگیری بیماران">
            <WorkspaceTabs />
            <PageHeader title="پیگیری بیماران" subtitle={`بیماران در حال درمان بدون نوبت: عقب‌افتاده پس از ${faNum(limits.behind_days)} روز، گم‌شده پس از ${faNum(limits.lost_days)} روز (قابل تغییر در «قوانین مطب»).`} />
            <div className="mb-4 max-w-md">
                <ChoiceCards size="sm" columns={3} value={kind} onChange={setKind} options={[{ value: 'all', label: `همه (${faNum(patients.length)})` }, { value: 'behind', label: `عقب‌افتاده (${faNum(count('behind'))})` }, { value: 'lost', label: `گم‌شده (${faNum(count('lost'))})` }]} />
            </div>
            <Card padded={false}>
                {!shown.length ? (
                    <EmptyState title="بیماری در این فهرست نیست">همهٔ بیماران در حال درمان نوبت دارند یا هنوز به فاصلهٔ پیگیری نرسیده‌اند.</EmptyState>
                ) : (
                    <ul className="divide-y divide-line">
                        {shown.map((p) => (
                            <li key={p.patient_id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                                <div className="min-w-0 flex-1">
                                    <Link href={route('patients.show', p.patient_id)} className="font-medium hover:underline">{p.name}</Link>
                                    <p className="text-[12px] text-muted">{p.treatment} · {p.last_visit ? `آخرین ویزیت ${faDate(p.last_visit)}` : `شروع درمان ${faDate(p.since)}`}{p.no_shows ? ` · ${faNum(p.no_shows)} عدم حضور` : ''}</p>
                                </div>
                                <StatusDot tone={p.kind === 'lost' ? 'bad' : 'warn'}>{p.kind === 'lost' ? 'گم‌شده' : 'عقب‌افتاده'} · {faNum(p.days)} روز</StatusDot>
                                {canBook && <button type="button" className="btn-primary min-h-11 text-[14px]" onClick={() => setBooking({ id: p.patient_id, name: p.name })}><CalendarPlus size={18} />نوبت بده</button>}
                                {p.mobile && <CallButton number={p.mobile} patientId={p.patient_id} className="btn-secondary min-h-11 text-[14px]" />}
                                <button type="button" className="btn-ghost min-h-11 text-[14px]" onClick={() => router.post(route('follow_up.remind', p.patient_id), {}, { preserveScroll: true })}><Send size={18} />یادآوری نوبت‌گیری</button>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
            {ortho && <Card title="کنترل نگهدارنده در دو هفتهٔ آینده یا گذشته" padded={false} className="mt-4">
                {!retention.length ? (
                    <p className="px-4 py-6 text-center text-[13px] text-muted">کنترل نگهدارنده‌ای نزدیک نیست.</p>
                ) : (
                    <ul className="divide-y divide-line">
                        {retention.map((c) => (
                            <li key={`${c.plan_id}-${c.seq}`} className="flex flex-wrap items-center gap-3 px-4 py-3">
                                <Link href={route('patients.show', c.patient_id)} className="min-w-0 flex-1 font-medium hover:underline">{c.name}</Link>
                                <StatusDot tone={c.due_on < today ? 'bad' : 'warn'}>کنترل {faNum(c.months)} ماهه · {faDate(c.due_on)}</StatusDot>
                                {c.mobile && <CallButton number={c.mobile} patientId={c.patient_id} className="btn-ghost min-h-9 text-[13px]" />}
                            </li>
                        ))}
                    </ul>
                )}
            </Card>}
            {booking && <BookingModal open onClose={() => setBooking(null)} types={types} patient={booking} />}
        </AppLayout>
    );
}
