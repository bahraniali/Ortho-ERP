import { Link, router, useForm, usePage } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';
import CheckInButton, { MissingDocs } from '@/Components/CheckInButton';
import { PatientPicker } from '@/Components/PatientPicker';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { STATUS_TONE, type CalendarAppointment } from '@/lib/appointments';
import { faDay, faDayShort, faNum, faTime } from '@/lib/format';
import { useFlip } from '@/lib/flip';
import { getJson } from '@/lib/http';
import { Bell, CalendarPlus, Check, ClipboardList, LogOut, Stethoscope, UserPlus, X } from '@/lib/icons';
import type { TodayProps } from '@/lib/offline/today';
import { useNow, useStampReload } from '@/lib/stampReload';
import type { SharedProps } from '@/types';

/** A visit as domain/visits/visits.ts `dayVisits` sends it. */
interface Visit {
    id: number;
    kind: 'scheduled' | 'walk_in' | 'emergency';
    kind_label: string;
    status: 'open' | 'done' | 'cancelled';
    status_label: string;
    patient: { id: number; name: string };
    appointment_id: number | null;
    /** Booked by the patient in the app or on Ortho.ir (server `bookedOnline`). */
    online: boolean;
    /** The appointment's own short note; never the patient's sealed notes. */
    note: string | null;
    type: string | null;
    clinician: string | null;
    reason: string | null;
    arrived_at: string;
    ended_at: string | null;
    unit: { id: number; name: string; seated_at: string } | null;
}

/** A unit as domain/visits/units.ts `unitStates` sends it. */
interface Unit {
    id: number;
    name: string;
    kind: string;
    visit: { id: number; patient: { id: number; name: string }; seated_at: string } | null;
}

/** An open doctor call as domain/visits/queue.ts `doctorQueue` sends it, already in queue order. */
interface QueueEntry {
    id: number;
    visit_id: number;
    status: 'waiting' | 'with_doctor';
    status_label: string;
    emergency: boolean;
    patient: { id: number; name: string };
    unit: string | null;
    note: string | null;
    clinician_id: number | null;
    clinician: string | null;
    doctor_id: number | null;
    doctor: string | null;
    called_at: string;
    started_at: string | null;
}

interface Me { staff_id: number; is_clinician: boolean; can_see_patients: boolean }

/** A visit's treatments and opened sessions, sent only to those who write sessions (decisions/0057). */
interface Clinical {
    treatments: Array<{ id: number; service: string }>;
    sessions: Array<{ id: number; treatment_id: number | null; status: string }>;
}

/**
 * Whole minutes from an instant to now. Waiting 20 minutes or more turns the badge amber so the desk
 * notices (development team's default 2026-10-30; to review with the reference clinic).
 */
const waited = (now: number, iso: string) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
const minutes = (now: number, iso: string) => (waited(now, iso) < 1 ? 'همین حالا' : `${faNum(waited(now, iso))} دقیقه`);

/** Clock time of an instant, in Tehran like the rest of the app. */
const clock = (iso: string) => faTime(new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tehran' }));

/**
 * «امروز» (phase 1, decisions/0049): who is on the way, who is in the clinic and who has left.
 * The visit is the patient's presence; the appointment only booked the time. The units card shows
 * who sits where (decisions/0050).
 */
export default function Today({ day, expected, visits, clinical, units, queue, me, clinicians, can_manage, can_seat, stamp }: {
    day: string; expected: CalendarAppointment[]; visits: Visit[]; clinical: Record<number, Clinical>; units: Unit[]; queue: QueueEntry[]; me: Me; clinicians: Array<{ id: number; name: string }>; can_manage: boolean; can_seat: boolean; stamp: string;
}) {
    // Every desk sees another desk's check-in, seating, call or walk-in within a few seconds (decisions/0051).
    useStampReload(route('today.stamp'), stamp, ['expected', 'visits', 'clinical', 'units', 'queue']);
    const calling = new Set(queue.map((q) => q.visit_id));
    // Held here, not in the row: after «خروج» the row moves to «رفته‌ها» and remounts, the modal must stay.
    const [checkout, setCheckout] = useState<{ v: Visit; start: 'leave' | 'book' } | null>(null);
    const now = useNow();
    const [walkIn, setWalkIn] = useState(false);
    const inClinic = visits.filter((v) => v.status === 'open');
    const left = visits.filter((v) => v.status !== 'open');
    // Rows slide to their new place and new ones rise when the board refreshes (owner's decisions 2026-11-15); the
    // stamp changes exactly when something on the board did.
    const board = useRef<HTMLDivElement>(null);
    useFlip(board, stamp);
    useOfflineCopy({ day, expected, visits, units, queue, clinicians }, stamp);
    return (
        <AppLayout title="امروز">
            <PageHeader
                title="امروز"
                // «،» rather than «·»: in the Persian font a middle dot reads as the digit zero.
                subtitle={`${faDay(day)}، ${faNum(inClinic.length)} نفر در مطب، ${faNum(expected.length)} نفر در راه`}
                actions={(
                    <div className="flex flex-wrap gap-2">
                        {/* Tomorrow's preparation list, for the assistant at the end of the day (decisions/0055). */}
                        <Link href={route('prep')} className="btn-secondary"><ClipboardList size={18} />آماده‌سازی فردا</Link>
                        {can_manage && <button type="button" className="btn-primary" onClick={() => setWalkIn(true)}><UserPlus size={18} />ورود بدون نوبت</button>}
                    </div>
                )}
            />
            <div ref={board} className="grid gap-5 lg:grid-cols-5">
                {units.length > 0 && (
                    <Card title="یونیت‌ها" className="lg:col-span-5">
                        <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3">
                            {units.map((u) => (
                                <li key={u.id} className={`rounded-xl border px-3 py-2 ${u.visit ? 'border-brand-100 bg-brand-50' : 'border-line'}`}>
                                    <p className="text-[12px] text-muted">{u.name}</p>
                                    {u.visit ? (
                                        <>
                                            <Link href={route('patients.show', u.visit.patient.id)} className="block truncate font-medium hover:text-brand-700">{u.visit.patient.name}</Link>
                                            <p className="text-[12px] text-muted">{minutes(now, u.visit.seated_at)}</p>
                                        </>
                                    ) : <p className="text-faint">خالی</p>}
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}
                <Card title={`صف پزشک${queue.length ? ` (${faNum(queue.length)})` : ''}`} className="lg:col-span-5" padded={false}>
                    {queue.length ? (
                        <ol className="divide-y divide-line">{queue.map((q, i) => <QueueRow key={q.id} q={q} place={i + 1} me={me} canSeat={can_seat} now={now} />)}</ol>
                    ) : (
                        <EmptyState title="کسی منتظر پزشک نیست." />
                    )}
                </Card>
                <Card title="در مطب" className="lg:col-span-3" padded={false}>
                    {inClinic.length ? (
                        <ul className="divide-y divide-line">{inClinic.map((v) => <VisitRow key={v.id} v={v} clinical={clinical[v.id]} canManage={can_manage} canLeave={can_seat} seat={can_seat ? units : null} now={now} calling={calling.has(v.id)} onCheckout={(start) => setCheckout({ v, start })} />)}</ul>
                    ) : (
                        <EmptyState title="کسی در مطب نیست." />
                    )}
                </Card>
                <Card title="در راه" className="lg:col-span-2" padded={false}>
                    {expected.length ? (
                        <ul className="divide-y divide-line">
                            {expected.map((a) => (
                                <li key={a.id} data-flip={`appt:${a.id}`} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                                    <span className="ltr w-12 shrink-0 text-center font-semibold">{faTime(a.start)}</span>
                                    <div className="min-w-0 flex-1">
                                        <span className="flex flex-wrap items-center gap-2">
                                            <Link href={route('patients.show', a.patient.id)} className="font-medium hover:text-brand-700">{a.patient.name}</Link>
                                            {a.online && <OnlineBadge />}
                                        </span>
                                        <p className="truncate text-[12px] text-muted">{a.type}</p>
                                        {a.note && <NoteLine note={a.note} />}
                                        <MissingDocs a={a} />
                                    </div>
                                    {a.status === 'confirmed' && can_manage
                                        ? <CheckInButton a={a} />
                                        : <StatusDot tone={STATUS_TONE[a.status]}>{a.status_label}</StatusDot>}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <EmptyState title="نوبت دیگری برای امروز نمانده است." />
                    )}
                </Card>
                {left.length > 0 && (
                    <Card title="رفته‌ها" className="lg:col-span-5" padded={false}>
                        <ul className="divide-y divide-line">{left.map((v) => <VisitRow key={v.id} v={v} canManage={can_manage} canLeave={false} seat={null} now={now} calling={false} onCheckout={(start) => setCheckout({ v, start })} />)}</ul>
                    </Card>
                )}
            </div>
            {checkout && <CheckoutModal v={checkout.v} start={checkout.start} canBook={can_manage} isClinician={me.is_clinician} onClose={() => setCheckout(null)} />}
            {walkIn && <WalkInModal clinicians={clinicians} onClose={() => setWalkIn(false)} />}
        </AppLayout>
    );
}

/**
 * Keeps this board on the device, encrypted, for when the internet is down (decisions/0349, owner's decision
 * 2026-11-15), each time the board changes. From the background file, so the page never waits for it.
 */
function useOfflineCopy(props: TodayProps, stamp: string) {
    const { auth } = usePage<SharedProps>().props;
    useEffect(() => {
        if (!auth?.clinic) return;
        void import('@/lib/offline/today').then((m) => m.keepToday(props, auth.clinic!.id, auth.user.id)).catch(() => undefined);
    // The stamp changes exactly when the board does (decisions/0051).
    }, [stamp, auth?.clinic?.id, auth?.user.id]);
}

/**
 * One place in the doctor's queue (decisions/0052). A doctor starts a waiting call (unless another
 * doctor was asked for) and finishes their own; whoever seats patients may take a waiting call back.
 */
function QueueRow({ q, place, me, canSeat, now }: { q: QueueEntry; place: number; me: Me; canSeat: boolean; now: number }) {
    const doctor = me.is_clinician && me.can_see_patients;
    const mine = !q.clinician_id || q.clinician_id === me.staff_id;
    const act = (name: 'calls.start' | 'calls.finish' | 'calls.withdraw') => router.post(route(name, q.id), {}, { preserveScroll: true });
    return (
        <li data-flip={`call:${q.id}`} className={`flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5 ${q.status === 'with_doctor' ? 'bg-brand-50' : ''}`}>
            <span className="w-8 shrink-0 text-center text-lg font-semibold text-muted">{faNum(place)}</span>
            <div className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                    <Link href={route('patients.show', q.patient.id)} className="font-medium hover:text-brand-700">{q.patient.name}</Link>
                    {q.unit && <Badge tone="brand">{q.unit}</Badge>}
                    {q.emergency && <Badge tone="bad">اورژانس</Badge>}
                </span>
                <p className="truncate text-[12px] text-muted">
                    {q.status === 'with_doctor' ? `با ${q.doctor ?? 'پزشک'}، ${minutes(now, q.started_at!)}` : `منتظر پزشک، ${minutes(now, q.called_at)}`}
                    {q.clinician && q.status === 'waiting' && `، برای ${q.clinician}`}
                    {q.note && `، ${q.note}`}
                </p>
            </div>
            <div className="flex gap-2">
                {doctor && q.status === 'waiting' && mine && <button type="button" className="btn-primary min-h-11" onClick={() => act('calls.start')}>شروع</button>}
                {doctor && q.status === 'with_doctor' && q.doctor_id === me.staff_id && <button type="button" className="btn-primary min-h-11" onClick={() => act('calls.finish')}><Check size={16} />تمام</button>}
                {canSeat && q.status === 'waiting' && <button type="button" className="btn-ghost min-h-11" onClick={() => act('calls.withdraw')}>پس گرفتن</button>}
            </div>
        </li>
    );
}

/** «آنلاین»: the patient booked this themselves (the app or Ortho.ir), so nobody here has spoken to them yet. */
function OnlineBadge() {
    return <Badge tone="info">آنلاین</Badge>;
}

/**
 * The appointment's note in one line, so the desk reads it without opening the appointment (owner's decisions
 * 2026-11-15): the whole text on hover (title) or on a tap, which unfolds it in place.
 */
function NoteLine({ note }: { note: string }) {
    const [whole, setWhole] = useState(false);
    return (
        <button type="button" title={note} aria-expanded={whole} onClick={() => setWhole(!whole)}
            className={`block max-w-full text-start text-[12px] text-ink ${whole ? 'whitespace-pre-wrap' : 'truncate'}`}>
            {note}
        </button>
    );
}

/** `seat` is the clinic's units when the person may seat patients, else null. */
function VisitRow({ v, clinical, canManage, canLeave, seat, now, calling, onCheckout }: {
    v: Visit; clinical?: Clinical; canManage: boolean; canLeave: boolean; seat: Unit[] | null; now: number; calling: boolean; onCheckout: (start: 'leave' | 'book') => void;
}) {
    const [cancelling, setCancelling] = useState(false);
    const [seatError, setSeatError] = useState('');
    const free = (seat ?? []).filter((u) => !u.visit);
    const post = (name: 'visits.seat' | 'visits.unseat' | 'visits.call', data: Record<string, number> = {}) =>
        router.post(route(name, v.id), data, { preserveScroll: true, onStart: () => setSeatError(''), onError: (e) => setSeatError(Object.values(e)[0] ?? '') });
    const form = useForm({ reason: '' });
    // «رفت» (left unseen) is for walk-ins; an appointment's visit is cancelled through the appointment.
    const closable = canManage && v.status === 'open' && !v.appointment_id;
    const cancel = () => {
        form.transform(() => ({ cancel: true, reason: form.data.reason || null }));
        form.post(route('visits.end', v.id), { preserveScroll: true });
    };
    return (
        <li data-flip={`visit:${v.id}`} className="px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center gap-3">
                <span className="ltr w-12 shrink-0 text-center font-semibold">{clock(v.arrived_at)}</span>
                <div className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                        <Link href={route('patients.show', v.patient.id)} className="font-medium hover:text-brand-700">{v.patient.name}</Link>
                        {v.online && <OnlineBadge />}
                        {v.kind !== 'scheduled' && <Badge tone={v.kind === 'emergency' ? 'bad' : 'warn'}>{v.kind_label}</Badge>}
                        {v.status === 'open' && (v.unit
                            ? <Badge tone="brand">{v.unit.name}، {minutes(now, v.unit.seated_at)}</Badge>
                            : <Badge tone={waited(now, v.arrived_at) >= 20 ? 'warn' : 'gray'}>منتظر، {minutes(now, v.arrived_at)}</Badge>)}
                    </span>
                    {(v.type || v.clinician || v.reason) && <p className="truncate text-[12px] text-muted">{[v.type, v.clinician, v.reason].filter(Boolean).join('، ')}</p>}
                    {v.note && <NoteLine note={v.note} />}
                </div>
                {v.status !== 'open' && <StatusDot tone={v.status === 'done' ? 'idle' : 'bad'}>{v.status_label}{v.ended_at && ` ساعت ${clock(v.ended_at)}`}</StatusDot>}
                {v.status === 'open' && !cancelling && (
                    <div className="flex flex-wrap gap-2">
                        {clinical && <SessionButtons visitId={v.id} clinical={clinical} />}
                        {canLeave && <button type="button" className="btn-secondary min-h-11" onClick={() => onCheckout('leave')}><LogOut size={16} />خروج بیمار</button>}
                        {closable && <button type="button" className="btn-ghost min-h-11" onClick={() => setCancelling(true)}><X size={16} />رفت</button>}
                    </div>
                )}
                {v.status === 'done' && canManage && <button type="button" className="btn-ghost min-h-11" onClick={() => onCheckout('book')}><CalendarPlus size={16} />نوبت بعد</button>}
            </div>
            {seat && v.status === 'open' && (seat.length > 0) && (
                <div className="mt-2 flex flex-wrap items-center gap-2 ps-15">
                    <select className="input min-h-11 w-auto" aria-label={`یونیت ${v.patient.name}`} value="" onChange={(e) => e.target.value && post('visits.seat', { resource_id: Number(e.target.value) })}>
                        <option value="">{v.unit ? 'جابه‌جایی به…' : 'نشاندن روی…'}</option>
                        {free.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                    {v.unit && !calling && <button type="button" className="btn-secondary min-h-11" onClick={() => post('visits.call')}><Bell size={16} />صدا زدن پزشک</button>}
                    {v.unit && <button type="button" className="btn-ghost min-h-11" onClick={() => post('visits.unseat')}>بلند شد</button>}
                    {seatError && <p className="text-[13px] text-bad">{seatError}</p>}
                </div>
            )}
            {cancelling && (
                <div className="mt-3 flex flex-wrap items-end gap-2">
                    <Field label="چرا ویزیت نشد؟" error={form.errors.reason} className="min-w-0 flex-1">
                        <input className="input" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} autoFocus />
                    </Field>
                    <button type="button" className="btn-danger min-h-11" disabled={!form.data.reason.trim() || form.processing} onClick={cancel}>ثبت</button>
                    <button type="button" className="btn-ghost min-h-11" onClick={() => setCancelling(false)}>انصراف</button>
                </div>
            )}
        </li>
    );
}

function WalkInModal({ clinicians, onClose }: { clinicians: Array<{ id: number; name: string }>; onClose: () => void }) {
    const [patientName, setPatientName] = useState('');
    const form = useForm({ patient_id: 0, kind: 'walk_in' as 'walk_in' | 'emergency', clinician_id: '' as number | '', reason: '' });
    const submit = () => {
        form.transform((d) => ({ ...d, clinician_id: d.clinician_id || null, reason: d.reason || null }));
        form.post(route('visits.store'), { preserveScroll: true, onSuccess: onClose });
    };
    return (
        <Modal open onClose={onClose} title="ورود بدون نوبت">
            <div className="flex flex-col gap-4">
                <Field label="بیمار" error={form.errors.patient_id}>
                    <PatientPicker value={patientName} onPick={(p) => { setPatientName(p.name); form.setData('patient_id', p.id); }} onClear={() => form.setData('patient_id', 0)} />
                </Field>
                <ChoiceCards columns={2} value={form.data.kind} onChange={(v) => form.setData('kind', v)}
                    options={[{ value: 'walk_in', label: 'بدون نوبت', hint: 'بیمار بدون نوبت آمده است' }, { value: 'emergency', label: 'اورژانس', hint: 'خارج از نوبت دیده می‌شود' }]} />
                {clinicians.length > 0 && (
                    <Field label="پزشک" error={form.errors.clinician_id}>
                        <select className="input" value={form.data.clinician_id} onChange={(e) => form.setData('clinician_id', e.target.value ? Number(e.target.value) : '')}>
                            <option value="">هر پزشکی</option>
                            {clinicians.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                    </Field>
                )}
                <Field label={form.data.kind === 'emergency' ? 'علت اورژانس' : 'علت مراجعه (اختیاری)'} error={form.errors.reason}>
                    <input className="input" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} placeholder={form.data.kind === 'emergency' ? 'مثلاً براکت کنده شده' : ''} />
                </Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={!form.data.patient_id || (form.data.kind === 'emergency' && !form.data.reason.trim()) || form.processing} onClick={submit}>ورود به مطب</button>
                </div>
            </div>
        </Modal>
    );
}

/** The next booking a leaving patient needs, as domain/visits/checkout.ts `nextBooking` sends it. */
interface NextBooking {
    patient: { id: number; name: string };
    stage: { stage_instance_id: number; label: string; type_id: number; type_name: string | null; window: { from: string; to: string | null } | null } | null;
    suggestions: Array<{ day: string; start: string; clinician_id: number | null }>;
}

/**
 * One «جلسه» button per active treatment (one general one without a treatment): unit, queue and file
 * all reach the same session, opened on first use (decisions/0057).
 */
function SessionButtons({ visitId, clinical }: { visitId: number; clinical: Clinical }) {
    const choices = clinical.treatments.length ? clinical.treatments.map((t) => ({ id: t.id as number | null, label: clinical.treatments.length > 1 ? `جلسهٔ ${t.service}` : 'جلسه' })) : [{ id: null, label: 'جلسه' }];
    return (
        <>
            {choices.map((c) => {
                const opened = clinical.sessions.find((s) => s.treatment_id === c.id);
                return opened
                    ? <Link key={c.id ?? 0} href={route('sessions.show', opened.id)} className="btn-secondary min-h-11"><Stethoscope size={16} />{c.label}</Link>
                    : <button key={c.id ?? 0} type="button" className="btn-secondary min-h-11" onClick={() => router.post(route('sessions.open', visitId), { treatment_id: c.id ?? '' })}><Stethoscope size={16} />{c.label}</button>;
            })}
        </>
    );
}

/**
 * «خروج بیمار» (decisions/0053; not «خروج» alone, which is signing out): the visit's outcome when its stage needs one, then three times for the next
 * visit, one tap to book. Opened at 'book' for a patient who has already left.
 */
function CheckoutModal({ v, start, canBook, isClinician, onClose }: { v: Visit; start: 'leave' | 'book'; canBook: boolean; isClinician: boolean; onClose: () => void }) {
    const [step, setStep] = useState(start);
    const [outcomes, setOutcomes] = useState<Array<{ key: string; label: string }> | null>(null);
    const [next, setNext] = useState<NextBooking | null>(null);
    const [picked, setPicked] = useState<number | null>(null);
    const [error, setError] = useState('');
    const leave = useForm({ outcome: '', reason: '' });
    useEffect(() => {
        if (step === 'leave') {
            const take = (list: Array<{ key: string; label: string }>) => {
                setOutcomes(list);
                // A doctor with one possible outcome has nothing to choose; everyone else starts on «later».
                if (isClinician && list.length === 1) leave.setData('outcome', list[0].key);
            };
            if (v.appointment_id) getJson<Array<{ key: string; label: string }>>(route('appointments.outcomes', v.appointment_id)).then(take).catch(() => setOutcomes([]));
            else setOutcomes([]);
        } else {
            getJson<NextBooking>(route('visits.next', v.id)).then((n) => { setNext(n); setPicked(n.suggestions.length ? 0 : null); }).catch(() => setError('پیشنهاد نوبت گرفته نشد.'));
        }
    }, [step, v.id, v.appointment_id]);
    const submitLeave = () => {
        leave.transform((d) => ({ outcome: d.outcome || null, reason: d.reason || null }));
        leave.post(route('visits.checkout', v.id), { preserveScroll: true, onSuccess: () => (canBook ? setStep('book') : onClose()) });
    };
    const book = () => {
        if (!next?.stage || picked === null) return;
        const s = next.suggestions[picked];
        router.post(route('appointments.store'), { patient_id: next.patient.id, appointment_type_id: next.stage.type_id, stage_instance_id: next.stage.stage_instance_id, day: s.day, start: s.start, clinician_id: s.clinician_id },
            { preserveScroll: true, onSuccess: onClose, onError: (e) => setError(Object.values(e)[0] ?? '') });
    };
    const leaveErrors = Object.values(leave.errors);
    return (
        <Modal open onClose={onClose} title={step === 'leave' ? `خروج ${v.patient.name}` : `نوبت بعد ${v.patient.name}`}>
            {step === 'leave' ? (
                outcomes === null ? <p className="text-muted">…</p> : (
                    <div className="flex flex-col gap-4">
                        {outcomes.length > 0 && (
                            // Leaving is apart from the stage's outcome (decisions/0057): «later» closes the visit and gives the doctor a task.
                            <ChoiceCards columns={2} value={leave.data.outcome} onChange={(o) => leave.setData('outcome', o)} label="نتیجهٔ مرحلهٔ درمان"
                                options={[...outcomes.map((o) => ({ value: o.key, label: o.label })), { value: '', label: 'پزشک بعداً ثبت کند' }]} />
                        )}
                        <p className="leading-7">
                            {!v.appointment_id ? 'ویزیت بدون نوبت بسته می‌شود و یونیت آزاد می‌شود.'
                                : outcomes.length > 0 && !leave.data.outcome ? 'ویزیت بسته و یونیت آزاد می‌شود. مرحلهٔ درمان باز می‌ماند و ثبت نتیجه به «کارها»ی پزشک می‌رود.'
                                    : 'ویزیت بسته می‌شود و یونیت آزاد می‌شود.'}
                        </p>
                        {outcomes.length > 0 && !leave.data.outcome && (
                            <Field label="علت (اختیاری)"><input className="input" aria-label="علت (اختیاری)" value={leave.data.reason} maxLength={300} onChange={(e) => leave.setData('reason', e.target.value)} /></Field>
                        )}
                        {leaveErrors.length > 0 && <p className="text-[13px] text-bad">{leaveErrors[0]}</p>}
                        <div className="flex justify-end gap-2">
                            <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                            <button type="button" className="btn-primary" disabled={leave.processing} onClick={submitLeave}><LogOut size={16} />خروج بیمار</button>
                        </div>
                    </div>
                )
            ) : !next ? <p className="text-muted">{error || '…'}</p> : !next.stage ? (
                <div className="flex flex-col gap-4">
                    <p className="leading-7">مرحلهٔ بعدی‌ای که نوبت لازم داشته باشد برای این بیمار باز نیست.</p>
                    <div className="flex justify-end"><button type="button" className="btn-primary" onClick={onClose}>بستن</button></div>
                </div>
            ) : (
                <div className="flex flex-col gap-4">
                    <p className="leading-7">
                        {next.stage.label}
                        {next.stage.window && <span className="text-muted">، بازه {faDayShort(next.stage.window.from)} تا {faDayShort(next.stage.window.to)}</span>}
                    </p>
                    {next.suggestions.length ? (
                        <ChoiceCards columns={3} value={picked} onChange={setPicked}
                            options={next.suggestions.map((s, i) => ({ value: i, label: faDayShort(s.day), hint: faTime(s.start) }))} />
                    ) : (
                        <p className="text-muted">در این بازه وقت خالی نیست؛ از تقویم نوبت بدهید.</p>
                    )}
                    {error && <p className="text-[13px] text-bad">{error}</p>}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-ghost" onClick={onClose}>بعداً</button>
                        {next.suggestions.length > 0 && <button type="button" className="btn-primary" disabled={picked === null} onClick={book}><CalendarPlus size={16} />ثبت نوبت</button>}
                    </div>
                </div>
            )}
        </Modal>
    );
}
