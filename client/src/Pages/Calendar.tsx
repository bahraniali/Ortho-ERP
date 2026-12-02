/**
 * The calendar: one day's visits by clinician, with blocks and working hours, booking on an empty
 * time, and each visit's actions. The rules live on the server; this page shows and sends.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useEffect, useMemo, useState } from 'react';
import BookingModal, { type BookingType } from '@/Components/BookingModal';
import CallButton from '@/Components/CallButton';
import ExportButton from '@/Components/ExportButton';
import CheckInButton, { MissingDocs } from '@/Components/CheckInButton';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { MedicalAlerts } from '@/Components/MedicalHistory';
import ToBookList from '@/Components/ToBookList';
import PatientGlance from '@/Components/patient/PatientGlance';
import { Badge, Card, Field, Modal, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { STATUS_TONE, type CalendarAppointment, type ToBook } from '@/lib/appointments';
import { getJson } from '@/lib/http';
import MoneyInput from '@/Components/MoneyInput';
import ReceiveFields, { newReceipt } from '@/Components/ReceiveFields';
import { addDays, faDateTime, faDay, faDayShort, faTime, hhmm, money, moneyUnitLabel, toLatinDigits, toPersianDigits } from '@/lib/format';
import { AlertTriangle, Ban, Cash, CalendarPlus, Check, ChevronLeft, ChevronRight, Move, XCircle } from '@/lib/icons';

interface Clinician { id: number; name: string; color: string | null; title: string | null; branches?: string[]; hours: Array<{ start: number; end: number }> }
interface BranchChip { value: string; label: string; color: string }
interface Block { id: number; owner_type: string; owner_id: number | null; start: number; end: number; reason: string | null }

const PX = 1.4; // pixels per minute
const UPCOMING = ['held', 'pending_payment', 'confirmed'];

export default function Calendar({ day, today, clinicians: allClinicians, appointments: allAppointments, branches = [], blocks, types, to_book, to_move = [], can_manage, can_record_payment, can_override_payment }: {
    day: string; today: string; clinicians: Clinician[]; appointments: CalendarAppointment[]; branches?: BranchChip[]; blocks: Block[]; types: Array<BookingType & { code: string; color: string | null }>;
    to_book: ToBook[]; to_move?: VisitToMove[]; can_manage: boolean; can_record_payment: boolean; can_override_payment: boolean;
}) {
    const [branch, setBranch] = useRememberedBranch(branches);
    // A doctor's column stays when they take this branch or have a visit of it today (decisions/0206).
    const appointments = branch ? allAppointments.filter((a) => a.branch === branch) : allAppointments;
    const clinicians = branch ? allClinicians.filter((c) => c.branches?.includes(branch) || appointments.some((a) => a.clinician_id === c.id)) : allClinicians;
    const [booking, setBooking] = useState<{ stage?: ToBook } | null>(null);
    const [selected, setSelected] = useState<CalendarAppointment | null>(null);
    const go = (d: string) => router.get(route('calendar'), { day: d }, { preserveScroll: true, preserveState: false });
    const visible = appointments.filter((a) => !a.status.startsWith('cancelled'));
    const cancelled = appointments.length - visible.length;

    const [from, to] = useMemo(() => {
        const mins = clinicians.flatMap((c) => c.hours.flatMap((h) => [h.start, h.end])).concat(visible.flatMap((a) => [a.start_min, a.end_min]));
        if (!mins.length) return [8 * 60, 20 * 60];
        return [Math.floor(Math.min(...mins) / 60) * 60, Math.ceil(Math.max(...mins) / 60) * 60];
    }, [clinicians, visible]);
    const hours = Array.from({ length: (to - from) / 60 + 1 }, (_, i) => from + i * 60);
    const clinicBlocks = blocks.filter((b) => b.owner_type === 'clinic');

    return (
        <AppLayout title="تقویم" wide>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1">
                    <button type="button" className="btn-secondary min-h-11 min-w-11 px-2" onClick={() => go(addDays(day, -1))} aria-label="روز قبل"><ChevronRight size={18} /></button>
                    <button type="button" className="btn-secondary min-h-11 min-w-11 px-2" onClick={() => go(addDays(day, 1))} aria-label="روز بعد"><ChevronLeft size={18} /></button>
                    <h1 className="mr-2 text-title">{faDay(day)}</h1>
                    {day !== today && <button type="button" className="btn-ghost text-[13px]" onClick={() => go(today)}>امروز</button>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <JalaliDateInput value={day} onChange={(v) => v && go(v)} maxYear={1410} />
                    {can_manage && <button type="button" className="btn-primary min-h-11" onClick={() => setBooking({})}><CalendarPlus size={18} />نوبت جدید</button>}
                </div>
            </div>
            {branches.length > 1 && (
                <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="نمایش نوبت‌های">
                    <button type="button" aria-pressed={!branch} className={chipClass(!branch)} onClick={() => setBranch(null)}>همه</button>
                    {branches.map((b) => (
                        <button key={b.value} type="button" aria-pressed={branch === b.value} className={chipClass(branch === b.value)} onClick={() => setBranch(b.value)}>
                            <span className="size-2 rounded-full" style={{ background: b.color }} aria-hidden />{b.label}
                        </button>
                    ))}
                </div>
            )}
            {clinicBlocks.length > 0 && <p className="mb-4 rounded-xl bg-sun px-4 py-2 text-[13px] text-sun-ink" role="note">مطب در بخشی از این روز بسته است{clinicBlocks[0].reason && `: ${clinicBlocks[0].reason}`}</p>}
            <div className="grid gap-5 xl:grid-cols-4">
                <Card padded={false} className="overflow-hidden xl:col-span-3">
                    {clinicians.length === 0 ? (
                        <p className="p-8 text-center text-muted">هیچ پزشکی تعریف نشده است. از «همکاران مطب» یک پزشک اضافه کنید.</p>
                    ) : (
                        <div className="overflow-x-auto">
                            <div className="flex min-w-fit">
                                <div className="sticky right-0 z-10 w-14 shrink-0 border-l border-line bg-surface">
                                    <div className="h-12 border-b border-line" />
                                    <div className="relative" style={{ height: (to - from) * PX }}>
                                        {hours.map((h) => <span key={h} className="absolute right-2 -translate-y-1/2 text-[12px] text-faint" style={{ top: (h - from) * PX }}>{faTime(hhmm(h))}</span>)}
                                    </div>
                                </div>
                                {clinicians.map((c) => (
                                    <div key={c.id} className="min-w-56 flex-1 border-l border-line last:border-l-0">
                                        <div className="flex h-12 items-center gap-2 border-b border-line px-3">
                                            <span className="h-2.5 w-2.5 rounded-full" style={{ background: c.color ?? 'var(--color-brand-500)' }} aria-hidden />
                                            <Link href={route('doctors.show', c.id)} className="truncate font-medium hover:text-brand-700">{c.name}</Link>
                                        </div>
                                        <div className="relative bg-subtle/60" style={{ height: (to - from) * PX }}>
                                            {c.hours.map((h, i) => <div key={i} className="absolute inset-x-0 bg-surface" style={{ top: (h.start - from) * PX, height: (h.end - h.start) * PX }} />)}
                                            {hours.map((h) => <div key={h} className="absolute inset-x-0 border-t border-line/70" style={{ top: (h - from) * PX }} />)}
                                            {blocks.filter((b) => b.owner_type === 'clinic' || (b.owner_type === 'staff' && b.owner_id === c.id)).map((b) => (
                                                <div key={b.id} className="absolute inset-x-0 flex items-start justify-center bg-[repeating-linear-gradient(-45deg,transparent_0_6px,rgb(0_0_0/0.05)_6px_12px)] pt-1 text-[12px] text-muted"
                                                    style={{ top: (Math.max(b.start, from) - from) * PX, height: (Math.min(b.end, to) - Math.max(b.start, from)) * PX }}>
                                                    {b.reason ?? 'بسته'}
                                                </div>
                                            ))}
                                            {visible.filter((a) => a.clinician_id === c.id).map((a) => (
                                                <button key={a.id} type="button" onClick={() => setSelected(a)} title={a.note ?? undefined}
                                                    className="press absolute inset-x-1 overflow-hidden rounded-xl border border-line bg-surface px-2 py-1 text-right shadow-card hover:border-brand-500"
                                                    style={{ top: (a.start_min - from) * PX + 1, height: Math.max((a.end_min - a.start_min) * PX - 2, 22), borderRightWidth: 4, borderRightColor: a.color ?? 'var(--color-brand-500)' }}>
                                                    <span className="flex items-center justify-between gap-1 text-[12px] leading-4">
                                                        <span className="flex min-w-0 items-center gap-1 font-semibold">{a.patient.alerts.length > 0 && <AlertTriangle size={13} className={`shrink-0 ${a.patient.alerts.some((x) => x.severity === 'critical') ? 'text-bad' : 'text-warn'}`} aria-label="هشدار پزشکی" />}<span className="truncate">{a.patient.name}</span></span>
                                                        <span className="shrink-0 text-faint">{faTime(a.start)}</span>
                                                    </span>
                                                    <span className="flex items-center justify-between gap-1 text-[12px] leading-4 text-muted">
                                                        <span className="truncate">{a.type}</span>
                                                        {/* «آنلاین»: the patient booked it in the app or on Ortho.ir (owner's decisions 2026-11-15). */}
                                                        {a.online && <span className="shrink-0 rounded-full bg-sky px-1.5 text-[11px] text-sky-ink">آنلاین</span>}
                                                        {a.status !== 'confirmed' && <StatusDot tone={STATUS_TONE[a.status]}><span className="text-[11px] font-normal">{a.status_label}</span></StatusDot>}
                                                    </span>
                                                    {/* The appointment's own note on one line, read without opening it; whole on hover (title) or in the panel a tap opens. */}
                                                    {a.note && <span className="block truncate text-[12px] leading-4 text-ink">{a.note}</span>}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                    {cancelled > 0 && <p className="border-t border-line px-4 py-2 text-[12px] text-faint">{toPersianDigits(String(cancelled))} نوبت لغوشده در این روز نمایش داده نمی‌شود.</p>}
                </Card>
                <div className="grid content-start gap-4">
                    {to_move.length > 0 && <ToMoveList items={to_move} />}
                    <Card title="منتظر نوبت" padded={false} className="content-start">
                        <ToBookList items={to_book} onBook={can_manage ? (i) => setBooking({ stage: i }) : undefined} />
                    </Card>
                </div>
            </div>
            {/* The day's visits, the cancelled ones too with their state; the branch chips filter only on screen (decisions/0341). */}
            <ExportButton dataset="appointments" filters={{ day }} />
            {booking && (
                <BookingModal open onClose={() => setBooking(null)} types={types} initialDay={day}
                    patient={booking.stage?.patient ?? null}
                    stage={booking.stage ? { id: booking.stage.stage_instance_id, label: booking.stage.label, type_id: booking.stage.type_id, window: booking.stage.window } : null} />
            )}
            {selected && <AppointmentPanel a={selected} canManage={can_manage} canRecordPayment={can_record_payment} canConfirmUnpaid={can_manage && can_override_payment} onClose={() => setSelected(null)} />}
        </AppLayout>
    );
}

/** One appointment: who and what, and the moves reception and the clinician make on it. */
function AppointmentPanel({ a, canManage, canRecordPayment, canConfirmUnpaid, onClose }: { a: CalendarAppointment; canManage: boolean; canRecordPayment: boolean; canConfirmUnpaid: boolean; onClose: () => void }) {
    const [mode, setMode] = useState<'view' | 'complete' | 'cancel' | 'move' | 'pay' | 'confirm'>('view');
    const pay = useForm(newReceipt(a.payment?.fee ?? 0));
    const [outcomes, setOutcomes] = useState<Array<{ key: string; label: string }> | null>(null);
    const form = useForm({ outcome: '', reason: '', status: '', day: '', start: '', override_reason: '' });
    const opts = { preserveScroll: true, onSuccess: () => onClose() };
    useEffect(() => {
        if (mode !== 'complete' || outcomes) return;
        getJson<Array<{ key: string; label: string }>>(route('appointments.outcomes', a.id)).then(setOutcomes).catch(() => setOutcomes([]));
    }, [mode]);
    const status = (s: string, reason?: string) => router.post(route('appointments.status', a.id), { status: s, reason: reason ?? null }, { ...opts, onError: (e) => form.setError(e as Record<string, string>) });
    const upcoming = UPCOMING.includes(a.status);
    const err = Object.values(form.errors)[0];

    return (
        <Modal open onClose={onClose} title={a.patient.name}>
            <div className="grid gap-4">
                <MedicalAlerts alerts={a.patient.alerts} />
                <dl className="grid grid-cols-2 gap-3 text-[13px]">
                    <div><dt className="text-faint">زمان</dt><dd className="font-medium">{faTime(a.start)} تا {faTime(a.end)}</dd></div>
                    <div><dt className="text-faint">نوع</dt><dd className="font-medium">{a.type}</dd></div>
                    <div><dt className="text-faint">وضعیت</dt><dd><StatusDot tone={STATUS_TONE[a.status]}>{a.status_label}</StatusDot></dd></div>
                    {a.resource && <div><dt className="text-faint">یونیت</dt><dd className="font-medium">{a.resource}</dd></div>}
                    {a.patient.mobile && <div><dt className="text-faint">موبایل</dt><dd><CallButton number={a.patient.mobile} patientId={a.patient.id} className="font-medium" /></dd></div>}
                    {a.note && <div className="col-span-2"><dt className="text-faint">یادداشت</dt><dd>{a.note}</dd></div>}
                    {a.override_reason && <div className="col-span-2"><dt className="text-faint">ثبت خارج از قانون</dt><dd className="text-warn">{a.override_reason}</dd></div>}
                    {a.online && <div className="col-span-2"><dt className="text-faint">ثبت</dt><dd>رزرو آنلاین بیمار</dd></div>}
                    {a.patient_confirmed && <div className="col-span-2"><dt className="text-faint">پاسخ به یادآوری</dt><dd><StatusDot tone="ok">بیمار گفته می‌آید</StatusDot></dd></div>}
                </dl>
                <MissingDocs a={a} />
                <PatientGlance patientId={a.patient.id} />
                {a.payment && (
                    <div className="rounded-xl bg-sun px-3 py-2 text-[13px] text-sun-ink">
                        در انتظار پرداخت {money(a.payment.fee)}{a.payment.due_at ? ` تا ${faDateTime(a.payment.due_at)}` : ' (رسید کارت‌به‌کارت در انتظار تأیید مالی)'}
                    </div>
                )}
                <Link href={route('patients.show', a.patient.id)} className="btn-secondary">پرونده بیمار</Link>
                {err && <p className="text-[13px] text-bad" role="alert">{err}</p>}

                {mode === 'view' && (a.status === 'confirmed' || a.status === 'checked_in' || upcoming) && (
                    <div className="grid grid-cols-2 gap-2 border-t border-line pt-4">
                        {a.status === 'pending_payment' && canRecordPayment && <button type="button" className="btn-primary min-h-11" onClick={() => setMode('pay')}><Cash size={16} />ثبت پرداخت</button>}
                        {a.status === 'pending_payment' && canConfirmUnpaid && <button type="button" className="btn-secondary min-h-11" onClick={() => setMode('confirm')}><Check size={16} />قطعی بدون پرداخت</button>}
                        {a.status === 'confirmed' && canManage && <CheckInButton a={a} onDone={onClose} />}
                        {(a.status === 'confirmed' || a.status === 'checked_in') && <button type="button" className="btn-primary min-h-11" onClick={() => setMode('complete')}><Check size={16} />انجام شد</button>}
                        {upcoming && canManage && <button type="button" className="btn-secondary min-h-11" onClick={() => setMode('move')}><Move size={16} />جابه‌جایی</button>}
                        {a.status === 'confirmed' && canManage && <button type="button" className="btn-secondary min-h-11" onClick={() => status('no_show')}><Ban size={16} />نیامد</button>}
                        {upcoming && canManage && <button type="button" className="btn-danger min-h-11" onClick={() => setMode('cancel')}><XCircle size={16} />لغو</button>}
                    </div>
                )}

                {mode === 'complete' && (
                    <div className="grid gap-3 border-t border-line pt-4">
                        {outcomes === null ? <div className="skeleton h-10" /> : outcomes.length > 1 ? (
                            <Field label="نتیجه ویزیت" hint="مرحله بعدی درمان بر اساس همین انتخاب باز می‌شود.">
                                <div className="grid gap-2">
                                    {outcomes.map((o) => (
                                        <button key={o.key} type="button" aria-pressed={form.data.outcome === o.key} onClick={() => form.setData('outcome', o.key)}
                                            className={`press min-h-11 rounded-xl border px-3 text-right ${form.data.outcome === o.key ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-line'}`}>{o.label}</button>
                                    ))}
                                </div>
                            </Field>
                        ) : (
                            <p className="text-[13px] text-muted">{a.in_treatment ? 'مرحله درمان با این ویزیت کامل می‌شود و مرحله بعد باز می‌شود.' : 'ویزیت انجام‌شده ثبت می‌شود.'}</p>
                        )}
                        <div className="flex justify-end gap-2">
                            <button type="button" className="btn-secondary" onClick={() => setMode('view')}>بازگشت</button>
                            <button type="button" className="btn-primary" disabled={form.processing || (outcomes !== null && outcomes.length > 1 && !form.data.outcome)} onClick={() => form.post(route('appointments.complete', a.id), opts)}>ثبت انجام ویزیت</button>
                        </div>
                    </div>
                )}

                {mode === 'pay' && (
                    <div className="grid gap-3 border-t border-line pt-4">
                        <Field label={`مبلغ (${moneyUnitLabel()})`} error={pay.errors.amount}>
                            <MoneyInput value={pay.data.amount} onChange={(v) => pay.setData('amount', v)} />
                        </Field>
                        <ReceiveFields data={pay.data} setData={pay.setData} errors={pay.errors} />
                        <div className="flex justify-end gap-2">
                            <button type="button" className="btn-secondary" onClick={() => setMode('view')}>بازگشت</button>
                            <button type="button" className="btn-primary" disabled={pay.processing || !pay.data.amount} onClick={() => pay.post(route('appointments.payments.store', a.id), opts)}>ثبت پرداخت</button>
                        </div>
                    </div>
                )}

                {mode === 'confirm' && (
                    <div className="grid gap-3 border-t border-line pt-4">
                        <Field label="دلیل قطعی کردن بدون پرداخت" hint="در گزارش‌ها به‌عنوان عبور از قانون پرداخت ثبت می‌شود."><input className="input" autoFocus value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>
                        <div className="flex justify-end gap-2">
                            <button type="button" className="btn-secondary" onClick={() => setMode('view')}>بازگشت</button>
                            <button type="button" className="btn-primary" disabled={!form.data.reason.trim()} onClick={() => status('confirmed', form.data.reason)}>قطعی کن</button>
                        </div>
                    </div>
                )}

                {mode === 'cancel' && (
                    <div className="grid gap-3 border-t border-line pt-4">
                        <Field label="دلیل لغو"><input className="input" autoFocus value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>
                        <div className="flex flex-wrap justify-end gap-2">
                            <button type="button" className="btn-secondary" onClick={() => setMode('view')}>بازگشت</button>
                            <button type="button" className="btn-secondary" disabled={!form.data.reason.trim()} onClick={() => status('cancelled_by_patient', form.data.reason)}>لغو به درخواست بیمار</button>
                            <button type="button" className="btn-danger" disabled={!form.data.reason.trim()} onClick={() => status('cancelled_by_clinic', form.data.reason)}>لغو از طرف مطب</button>
                        </div>
                    </div>
                )}

                {mode === 'move' && (
                    <div className="grid gap-3 border-t border-line pt-4">
                        <Field label="روز جدید" error={form.errors.day}><JalaliDateInput optional value={form.data.day} onChange={(v) => form.setData('day', v)} maxYear={1410} /></Field>
                        <Field label="ساعت" error={form.errors.start}><input className="input ltr" placeholder="10:30" value={form.data.start} onChange={(e) => form.setData('start', toLatinDigits(e.target.value))} /></Field>
                        <Field label="دلیل جابه‌جایی"><input className="input" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>
                        {(form.errors.override_reason || /دلیل/.test(String(err ?? ''))) && (
                            <Field label="دلیل ثبت خارج از قانون" error={form.errors.override_reason}><input className="input" value={form.data.override_reason} onChange={(e) => form.setData('override_reason', e.target.value)} /></Field>
                        )}
                        <div className="flex justify-end gap-2">
                            <button type="button" className="btn-secondary" onClick={() => setMode('view')}>بازگشت</button>
                            <button type="button" className="btn-primary" disabled={form.processing || !form.data.day || !form.data.start} onClick={() => form.post(route('appointments.move', a.id), opts)}>جابه‌جا کن</button>
                        </div>
                    </div>
                )}
            </div>
        </Modal>
    );
}

/** A visit whose doctor went on leave, the clinic closed, or the doctor's hours changed after booking. */
interface VisitToMove { id: number; day: string; start: number; patient: { id: number; name: string }; clinician: string; reason_label: string }

/**
 * «نیاز به جابه‌جایی» (decisions/0196): leave never cancels a visit by itself; reception calls the
 * patient and moves it from that day's calendar.
 */
function ToMoveList({ items }: { items: VisitToMove[] }) {
    return (
        <Card title={<span className="flex items-center gap-2">نیاز به جابه‌جایی <Badge tone="warn">{toPersianDigits(String(items.length))}</Badge></span>} padded={false}>
            <ul className="divide-y divide-line">
                {items.slice(0, 20).map((v) => (
                    <li key={v.id}>
                        <Link href={route('calendar', { day: v.day })} className="block px-4 py-2.5 hover:bg-canvas">
                            <p className="text-[14px] font-medium">{v.patient.name}</p>
                            <p className="text-[12px] text-muted">{faDayShort(v.day)} ساعت {faTime(v.start)} · {v.clinician} · <span className="text-warn">{v.reason_label}</span></p>
                        </Link>
                    </li>
                ))}
            </ul>
        </Card>
    );
}


const BRANCH_KEY = 'calendar.branch';

/** The filter chip's look, the same as the patients list's ready filters. */
const chipClass = (on: boolean) => `flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors ${on ? 'border-brand-300 bg-brand-50 font-medium text-brand-700' : 'border-line text-muted hover:bg-canvas'}`;

/**
 * The branch this viewer filtered by last, kept in their own browser only (a convenience, never
 * shared); a branch the clinic no longer has falls back to «همه». Storage may be blocked: then the
 * filter simply starts at «همه».
 */
function useRememberedBranch(branches: BranchChip[]): [string | null, (b: string | null) => void] {
    const [branch, setState] = useState<string | null>(() => {
        try {
            return localStorage.getItem(BRANCH_KEY);
        } catch {
            return null;
        }
    });
    const set = (b: string | null) => {
        setState(b);
        try {
            if (b) localStorage.setItem(BRANCH_KEY, b);
            else localStorage.removeItem(BRANCH_KEY);
        } catch {
            /* storage blocked: the choice lasts for this page only */
        }
    };
    return [branch && branches.some((x) => x.value === branch) ? branch : null, set];
}
