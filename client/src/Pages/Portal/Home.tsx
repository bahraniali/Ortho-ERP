/**
 * The patient portal's home: the people this mobile may act for, their visits, booking and moving a visit,
 * paying what is due and their documents, each as the clinic allows.
 */
import { Link, router, usePage } from '@inertiajs/react';
import { useState } from 'react';
import { DocumentsCard } from '@/Components/Documents';
import { SlotPicker } from '@/Components/SlotPicker';
import { Badge, Card, Modal } from '@/Components/ui';
import { ask } from '@/lib/confirm';
import { faDateTime, faDay, faDayShort, faTime, toman } from '@/lib/format';
import { Building2, Calendar, CalendarPlus, Clock, CreditCard, Hourglass, Move, Wallet, XCircle } from '@/lib/icons';
import PortalLayout from '@/Layouts/PortalLayout';
import type { DocumentRow, PaymentRow, SharedProps } from '@/types';

interface Person { patient_id: number; name: string; relation: string; can_book: boolean; can_pay: boolean }
interface Appointment {
    id: number;
    patient_id: number;
    day: string;
    start: string;
    status: string;
    status_label: string;
    type: string;
    clinician: string | null;
    upcoming: boolean;
    can_change: boolean;
    change_note: string | null;
    payment: { due: number; submitted: number; due_at: string | null } | null;
}
interface ToBook { stage_instance_id: number; label: string; type_name: string | null; self_bookable: boolean; fee: number; window: { from: string; to: string } | null; overdue: boolean; patient: { id: number; name: string } }

interface WaitEntry { id: number; patient_id: number; type: string; range: string; status_label: string; earlier_than_visit: number | null; stage_instance_id: number | null; offer: { when: string; until: string } | null }

/** A booking request on the clinic's cloud copy, waiting for the clinic server or refused by it (decisions/0365). */
interface BookingRequest { id: string; patient_id: number; day: string; start: string; status: 'pending' | 'rejected'; reason: string | null }

interface Props {
    people: Person[];
    appointments: Appointment[];
    to_book: ToBook[];
    documents: Record<number, DocumentRow[]>;
    payments: Record<number, PaymentRow[]>;
    waitlist: WaitEntry[];
    document_kinds: string[];
    can_switch_clinic: boolean;
    requests: BookingRequest[];
}

const KIND_LABELS: Record<string, string> = { opg: 'OPG (عکس پانورامیک)', ceph: 'سفالومتری', photos: 'عکس دندان‌ها', scan: 'اسکن یا قالب', other: 'سایر' };
const TONES: Record<string, 'ok' | 'warn' | 'bad' | 'gray' | 'brand'> = { confirmed: 'ok', pending_payment: 'warn', held: 'warn', checked_in: 'brand', completed: 'gray', no_show: 'bad', expired: 'gray', cancelled_by_patient: 'gray', cancelled_by_clinic: 'gray' };

export default function Home({ people, appointments, to_book, documents, payments, waitlist, document_kinds, can_switch_clinic, requests = [] }: Props) {
    const [current, setCurrent] = useState(people[0]?.patient_id ?? 0);
    const [booking, setBooking] = useState<{ title: string; url: (from?: string) => string; submit: (day: string, start: string) => void } | null>(null);
    const [busy, setBusy] = useState(false);
    const { errors } = usePage<SharedProps>().props;
    const person = people.find((p) => p.patient_id === current);

    if (!person) {
        return (
            <PortalLayout title="صفحهٔ بیمار">
                <Card><p className="text-muted">پرونده‌ای با این شماره در این مطب پیدا نشد.</p></Card>
            </PortalLayout>
        );
    }
    const mine = appointments.filter((a) => a.patient_id === current);
    const upcoming = mine.filter((a) => a.upcoming || a.status === 'checked_in');
    const past = mine.filter((a) => !a.upcoming && a.status !== 'checked_in').reverse();
    const open = to_book.filter((s) => s.patient.id === current);
    const waiting = waitlist.filter((w) => w.patient_id === current);
    const asked = requests.filter((r) => r.patient_id === current);
    const waitingFor = (appointmentId: number) => waiting.some((w) => w.earlier_than_visit === appointmentId);

    const visit = (url: string, data: Record<string, string | number>) => {
        setBusy(true);
        router.post(url, data, { onSuccess: () => setBooking(null), onFinish: () => setBusy(false) });
    };
    const book = (s: ToBook) =>
        setBooking({
            title: `نوبت ${s.label}`,
            url: (from) => route('portal.slots') + `?stage=${s.stage_instance_id}${from ? `&from=${from}` : ''}`,
            submit: (day, start) => visit(route('portal.book'), { stage_instance_id: s.stage_instance_id, day, start, idempotency_key: `${s.stage_instance_id}-${day}-${start}-${Date.now()}` }),
        });
    const move = (a: Appointment) =>
        setBooking({
            title: `جابه‌جایی نوبت ${faDayShort(a.day)}`,
            url: (from) => route('portal.move.slots', a.id) + (from ? `?from=${from}` : ''),
            submit: (day, start) => visit(route('portal.move', a.id), { day, start }),
        });
    const joinWaitlist = (data: { appointment_id?: number; stage_instance_id?: number }) => router.post(route('portal.waitlist.join'), data, { preserveScroll: true });
    const leaveWaitlist = async (w: WaitEntry) => {
        if (await ask('از فهرست انتظار خارج شوید؟', { ok: 'خروج' })) router.delete(route('portal.waitlist.leave', w.id), { preserveScroll: true });
    };
    const cancel = async (a: Appointment) => {
        if (await ask(`نوبت ${faDay(a.day)} ساعت ${faTime(a.start)} لغو شود؟`, { ok: 'لغو نوبت', danger: true })) router.post(route('portal.cancel', a.id));
    };

    return (
        <PortalLayout
            title="صفحهٔ بیمار"
            actions={can_switch_clinic && <Link href={route('portal.clinics')} className="btn-ghost min-h-11 min-w-11" title="تغییر مطب" aria-label="تغییر مطب"><Building2 size={18} /></Link>}
        >
            {people.length > 1 && (
                <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="بیماران">
                    {people.map((p) => (
                        <button key={p.patient_id} type="button" role="tab" aria-selected={p.patient_id === current} onClick={() => setCurrent(p.patient_id)}
                            className={`min-h-11 shrink-0 rounded-full border px-4 text-[14px] ${p.patient_id === current ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-line bg-surface'}`}>
                            {p.name}
                        </button>
                    ))}
                </div>
            )}
            <h1 className="mb-4 text-xl font-bold">{person.name}{person.relation !== 'خودم' && <span className="mr-2 text-[13px] font-normal text-muted">({person.relation})</span>}</h1>

            <div className="grid gap-4">
                <Card title={<span className="flex items-center gap-2"><Calendar size={16} />نوبت‌های پیش رو</span>}>
                    {asked.length > 0 && (
                        <ul className="mb-3 grid gap-2">
                            {asked.map((r) => (
                                <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-line p-3">
                                    <div>
                                        <p className="font-semibold">{faDay(r.day)}، ساعت {faTime(r.start)}</p>
                                        {r.reason && <p className="text-[13px] text-bad">{r.reason}</p>}
                                    </div>
                                    <Badge tone={r.status === 'rejected' ? 'bad' : 'warn'}>{r.status === 'rejected' ? 'پذیرفته نشد' : 'در انتظار تأیید مطب'}</Badge>
                                </li>
                            ))}
                        </ul>
                    )}
                    {upcoming.length ? (
                        <ul className="grid gap-3">
                            {upcoming.map((a) => (
                                <li key={a.id} className="rounded-xl border border-line p-3">
                                    <div className="flex flex-wrap items-start justify-between gap-2">
                                        <div>
                                            <p className="font-semibold">{faDay(a.day)}، ساعت {faTime(a.start)}</p>
                                            <p className="text-[13px] text-muted">{a.type}{a.clinician ? `، ${a.clinician}` : ''}</p>
                                        </div>
                                        <Badge tone={TONES[a.status] ?? 'gray'}>{a.status_label}</Badge>
                                    </div>
                                    {a.payment && (
                                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sun px-3 py-2 text-[13px] text-sun-ink">
                                            {a.payment.submitted >= a.payment.due ? (
                                                <span>رسید پرداخت شما ثبت شده و در انتظار تأیید واحد مالی است.</span>
                                            ) : (
                                                <span>{toman(a.payment.due)} تا {faDateTime(a.payment.due_at)} پرداخت شود، وگرنه نوبت آزاد می‌شود.</span>
                                            )}
                                            {person.can_pay && a.payment.submitted < a.payment.due && <Link href={route('portal.pay', a.id)} className="btn-primary min-h-10"><CreditCard size={16} />پرداخت</Link>}
                                        </div>
                                    )}
                                    {person.can_book && a.upcoming && (
                                        <div className="mt-3 flex flex-wrap items-center gap-2">
                                            {a.can_change ? (
                                                <>
                                                    <button type="button" className="btn-secondary min-h-10" onClick={() => move(a)}><Move size={16} />جابه‌جایی</button>
                                                    <button type="button" className="btn-ghost min-h-10 text-bad" onClick={() => cancel(a)}><XCircle size={16} />لغو</button>
                                                    {!waitingFor(a.id) && <button type="button" className="btn-ghost min-h-10" onClick={() => joinWaitlist({ appointment_id: a.id })}><Hourglass size={16} />زودتر خالی شد خبرم کن</button>}
                                                </>
                                            ) : a.change_note && <p className="text-[12px] text-faint">{a.change_note}</p>}
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                    ) : <p className="text-[13px] text-muted">نوبت فعالی ندارید.</p>}
                </Card>

                {open.length > 0 && (
                    <Card title={<span className="flex items-center gap-2"><CalendarPlus size={16} />نوبت بگیرید</span>}>
                        <ul className="grid gap-3">
                            {open.map((s) => (
                                <li key={s.stage_instance_id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3">
                                    <div className="min-w-0">
                                        <p className="font-semibold">{s.label}</p>
                                        <p className="text-[13px] text-muted">{s.window ? <>بازه مناسب: {faDayShort(s.window.from)} تا {faDayShort(s.window.to)}</> : 'هر زمان مناسب'}</p>
                                        {s.fee > 0 && <p className="text-[13px] text-muted">هزینه رزرو: {toman(s.fee)}</p>}
                                        {s.overdue && <p className="text-[12px] text-bad">زمان این ویزیت گذشته است؛ هرچه زودتر نوبت بگیرید.</p>}
                                    </div>
                                    {s.self_bookable && person.can_book ? (
                                        <div className="flex flex-wrap gap-2">
                                            <button type="button" className="btn-primary min-h-10" onClick={() => book(s)}><Clock size={16} />انتخاب زمان</button>
                                            {!waiting.some((w) => !w.earlier_than_visit && w.stage_instance_id === s.stage_instance_id) && <button type="button" className="btn-ghost min-h-10" onClick={() => joinWaitlist({ stage_instance_id: s.stage_instance_id })}><Hourglass size={16} />زمانی خالی شد خبرم کن</button>}
                                        </div>
                                    ) : <span className="text-[12px] text-faint">این نوبت را پذیرش مطب ثبت می‌کند.</span>}
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}

                {waiting.length > 0 && (
                    <Card title={<span className="flex items-center gap-2"><Hourglass size={16} />فهرست انتظار</span>}>
                        <ul className="grid gap-3">
                            {waiting.map((w) => (
                                <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-3">
                                    <div className="min-w-0">
                                        <p className="font-semibold">{w.type}{w.earlier_than_visit ? '، زمان زودتر' : ''}</p>
                                        <p className="text-[13px] text-muted">{w.range}</p>
                                        {w.offer ? <p className="text-[13px] text-brand-700">زمان {w.offer.when} برایتان فرستاده شده؛ تا {w.offer.until} پاسخ دهید.</p> : <p className="text-[12px] text-faint">اگر زمانی آزاد شود برایتان پیام می‌آید.</p>}
                                    </div>
                                    {person.can_book && <button type="button" className="btn-ghost min-h-10 text-bad" onClick={() => leaveWaitlist(w)}>خروج از فهرست</button>}
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}

                <DocumentsCard
                    documents={documents[current] ?? []}
                    kinds={Object.fromEntries(document_kinds.map((k) => [k, KIND_LABELS[k] ?? k]))}
                    uploadUrl={(kind) => route('portal.documents.store', current) + `?kind=${kind}`}
                    fileUrl={(id) => route('portal.documents.show', id)}
                    hint="عکس یا PDF تا ۱۵ مگابایت. مدارک پس از بررسی مطب در پرونده ثبت می‌شوند."
                />

                {(payments[current] ?? []).length > 0 && (
                    <Card title={<span className="flex items-center gap-2"><Wallet size={16} />پرداخت‌ها</span>}>
                        <ul className="divide-y divide-line text-[13px]">
                            {payments[current].map((p) => (
                                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                    <span>{toman(p.amount)}، {p.method_label}{p.ref_id ? `، کد پیگیری ${p.ref_id}` : ''}</span>
                                    <span className="flex items-center gap-2 text-faint">{faDateTime(p.paid_at ?? p.created_at)}<Badge tone={p.status === 'paid' ? 'ok' : p.status === 'submitted' ? 'warn' : 'gray'}>{p.status_label}</Badge></span>
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}

                {past.length > 0 && (
                    <Card title="نوبت‌های گذشته">
                        <ul className="divide-y divide-line text-[13px]">
                            {past.slice(0, 10).map((a) => (
                                <li key={a.id} className="flex items-center justify-between gap-2 py-2">
                                    <span>{faDayShort(a.day)}، ساعت {faTime(a.start)}، {a.type}</span>
                                    <Badge tone={TONES[a.status] ?? 'gray'}>{a.status_label}</Badge>
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}
            </div>

            <Modal open={!!booking} onClose={() => setBooking(null)} title={booking?.title ?? ''}>
                {booking && <SlotPicker key={booking.title} url={booking.url} busy={busy} error={errors.start ?? errors.day ?? errors.stage_instance_id} onPick={booking.submit} />}
            </Modal>
        </PortalLayout>
    );
}
