import { useForm } from '@inertiajs/react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { MedicalAlerts } from '@/Components/MedicalHistory';
import JalaliDateInput from '@/Components/JalaliDateInput';
import TimeInput from '@/Components/TimeInput';
import { Field, Modal } from '@/Components/ui';
import { PatientPicker } from '@/Components/PatientPicker';
import { getJson } from '@/lib/http';
import { ChevronLeft, ChevronRight, Info, Loader2, Route } from '@/lib/icons';
import { addDays, faDay, faDayShort, faTime, hhmm } from '@/lib/format';
import { todayIso } from '@/lib/jalali';
import type { MedicalAlert, Window } from '@/types';
import type { ConsultQuote, DepositChoice } from '@/Components/rare/ConsultBox';

/** Fee, documents and deposit of a consultation visit (decisions/0308), loaded only when the visit is one. */
const ConsultBox = lazy(() => import('@/Components/rare/ConsultBox'));

export interface BookingType { id: number; name: string; duration_min: number }
interface Doctor { id: number; name: string; title: string | null; color: string | null }
interface DaySlots { day: string; slots: Array<{ start: number; clinicianId: number | null }>; reasons: Array<{ code: string; label: string }> }
/** A treatment stage this visit can be booked for. */
export interface BookableStage { id: number; label: string; type_id: number | null; window: Window | null }

/**
 * Book a visit: pick the patient (unless given), the type (fixed for a treatment stage), the doctor
 * (a stage's visit starts on its treatment's doctor, reception may pick another or «اولین وقت
 * خالی», decisions/0194), then a free time from the week view. Times outside the rules can still be entered with a reason, for
 * the roles the clinic allows; the server re-checks everything.
 * Opened without a stage while the patient has open treatment stages waiting for a visit (`waiting`), the first
 * one's type is picked and the visit is booked for the stage of the chosen type, unless the desk asks for a
 * separate visit; the server links such a booking by itself too (decisions/0295).
 */
export default function BookingModal({ open, onClose, onBooked, types, patient, stage, waiting = [], initialDay }: {
    open: boolean;
    onClose: () => void;
    /** Called once the visit is booked, before the modal closes (the waitlist ends its entry, decisions/0321). */
    onBooked?: () => void;
    types: BookingType[];
    patient?: { id: number; name: string; alerts?: MedicalAlert[] } | null;
    stage?: BookableStage | null;
    /** The patient's open stages that wait for a visit and have none; only when `stage` is not given. */
    waiting?: BookableStage[];
    initialDay?: string;
}) {
    const offered = stage ? [] : waiting.filter((s) => s.type_id !== null);
    /** False: the desk wants a visit of its own, not the waiting stage's (sent as `link_stage: false`). */
    const [join, setJoin] = useState(true);
    const firstDay = (s: BookableStage | null | undefined = stage ?? offered[0]) => {
        const today = todayIso();
        const from = s?.window?.from && s.window.from > today ? s.window.from : initialDay && initialDay > today ? initialDay : today;
        return from;
    };
    const form = useForm({
        patient_id: patient?.id ?? (null as number | null),
        appointment_type_id: stage?.type_id ?? offered[0]?.type_id ?? (types[0]?.id ?? null),
        stage_instance_id: stage?.id ?? null,
        clinician_id: null as number | null,
        day: '',
        start: '',
        note: '',
        override_reason: '',
        idempotency_key: '',
        deposit: null as DepositChoice | null,
        deposit_method: 'cash' as 'cash' | 'pos',
    });
    const [quote, setQuote] = useState<ConsultQuote | null>(null);
    const [weekStart, setWeekStart] = useState(firstDay);
    const [week, setWeek] = useState<DaySlots[] | null>(null);
    const [loading, setLoading] = useState(false);
    const [manual, setManual] = useState(false);
    const [patientName, setPatientName] = useState(patient?.name ?? '');
    const [alerts, setAlerts] = useState<MedicalAlert[]>(patient?.alerts ?? []);
    const [doctors, setDoctors] = useState<Doctor[]>([]);
    /** The doctor reception asked for; null = the first free time with any doctor. */
    const [doctor, setDoctor] = useState<number | null>(null);
    const suggested = offered.find((s) => s.type_id === form.data.appointment_type_id) ?? null;
    /** The stage this visit is booked for: the given one, else the waiting stage of the chosen type the desk kept. */
    const linked = stage ?? (join ? suggested : null);

    useEffect(() => {
        if (!open) return;
        form.setData((d) => ({ ...d, patient_id: patient?.id ?? null, appointment_type_id: stage?.type_id ?? offered[0]?.type_id ?? types[0]?.id ?? null, stage_instance_id: stage?.id ?? null, clinician_id: null, day: '', start: '', override_reason: '', note: '', idempotency_key: crypto.randomUUID(), deposit: null }));
        setJoin(true);
        setPatientName(patient?.name ?? '');
        setAlerts(patient?.alerts ?? []);
        setWeekStart(firstDay());
        setManual(false);
        form.clearErrors();
    }, [open, patient?.id, stage?.id]);

    useEffect(() => {
        if (!open || !form.data.appointment_type_id) return;
        let gone = false;
        const request = new AbortController();
        getJson<{ doctors: Doctor[]; preferred: number | null }>(route('calendar.doctors', { type: form.data.appointment_type_id, ...(linked ? { stage: linked.id } : {}) }), { signal: request.signal })
            .then((r) => {
                if (gone) return;
                setDoctors(r.doctors);
                setDoctor((d) => r.preferred ?? (r.doctors.some((x) => x.id === d) ? d : null));
            })
            .catch(() => !gone && setDoctors([]));
        return () => {
            gone = true;
            request.abort();
        };
    }, [open, form.data.appointment_type_id, linked?.id]);

    useEffect(() => {
        if (!open || !form.data.appointment_type_id) return;
        let gone = false;
        const request = new AbortController();
        setLoading(true);
        getJson<DaySlots[]>(route('calendar.slots', { type: form.data.appointment_type_id, from: weekStart, to: addDays(weekStart, 6), ...(doctor ? { clinician: doctor } : {}) }), { signal: request.signal })
            .then((r) => !gone && setWeek(r))
            .catch(() => !gone && setWeek([]))
            .finally(() => !gone && setLoading(false));
        return () => {
            gone = true;
            request.abort();
        };
    }, [open, form.data.appointment_type_id, weekStart, doctor]);

    // A consultation's fee, missing documents and deposit (decisions/0308); a treatment stage's visit is none.
    useEffect(() => {
        setQuote(null);
        if (!open || stage || !form.data.patient_id || !form.data.appointment_type_id) return;
        let gone = false;
        getJson<ConsultQuote>(route('appointments.consultation', { patient: form.data.patient_id, type: form.data.appointment_type_id }))
            .then((q) => {
                if (gone || !q.consultation) return;
                setQuote(q);
                form.setData('deposit', q.deposit.mode === 'off' ? null : q.deposit.link ? 'link' : q.deposit.now ? 'now' : 'none');
            })
            .catch(() => undefined);
        return () => { gone = true; };
    }, [open, form.data.patient_id, form.data.appointment_type_id]);

    const pickDoctor = (id: number | null) => {
        setDoctor(id);
        form.setData((x) => ({ ...x, clinician_id: id, day: '', start: '' }));
    };
    const doctorName = (id: number | null) => doctors.find((d) => d.id === id)?.name ?? null;
    const chosenName = doctorName(form.data.clinician_id);

    const submit = () => {
        form.transform((d) => ({ ...d, stage_instance_id: linked?.id ?? null, ...(suggested && !join ? { link_stage: false } : {}) }));
        form.post(route('appointments.store'), { preserveScroll: true, onSuccess: () => { onBooked?.(); onClose(); } });
    };
    const inWindow = (day: string) => !linked?.window || (day >= linked.window.from && day <= linked.window.to);
    const needsReason = !!form.errors.override_reason || /دلیل/.test(Object.values(form.errors).join(' ')) || manual;

    return (
        <Modal open={open} onClose={onClose} title={stage ? `نوبت «${stage.label}»` : 'نوبت جدید'} wide>
            <div className="grid gap-4">
                {!patient && (
                    <Field label="بیمار" error={form.errors.patient_id}>
                        <PatientPicker value={patientName} onPick={(p) => { form.setData('patient_id', p.id); setPatientName(p.name); setAlerts(p.alerts ?? []); }} onClear={() => { form.setData('patient_id', null); setAlerts([]); }} />
                    </Field>
                )}
                <MedicalAlerts alerts={alerts} />
                {!stage && (
                    <Field label="نوع نوبت" error={form.errors.appointment_type_id}>
                        <select className="input" value={form.data.appointment_type_id ?? ''} onChange={(e) => { const id = Number(e.target.value); form.setData((d) => ({ ...d, appointment_type_id: id, day: '', start: '' })); setWeekStart(firstDay(offered.find((s) => s.type_id === id) ?? null)); }}>
                            {types.map((t) => <option key={t.id} value={t.id}>{t.name} ({faTime(String(t.duration_min))} دقیقه)</option>)}
                        </select>
                    </Field>
                )}
                {suggested && (
                    <div className="grid gap-2 rounded-xl border border-brand-100 bg-brand-50/60 px-3 py-2 text-[13px]">
                        <p className="flex items-center gap-2 text-brand-700"><Route size={16} className="shrink-0" />{join ? <>این نوبت برای مرحلهٔ درمان «{suggested.label}» ثبت می‌شود.</> : <>نوبت جداگانه؛ مرحلهٔ «{suggested.label}» همچنان منتظر نوبت می‌ماند.</>}</p>
                        <label className="flex min-h-9 cursor-pointer items-center gap-2 text-muted">
                            <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={!join} onChange={(e) => setJoin(!e.target.checked)} />
                            نوبت جداگانه، بدون این مرحله
                        </label>
                    </div>
                )}
                {quote && (
                    <Suspense fallback={null}>
                        <ConsultBox quote={quote} choice={form.data.deposit} method={form.data.deposit_method} error={(form.errors as Record<string, string>).deposit} onChoice={(c) => form.setData('deposit', c)} onMethod={(m) => form.setData('deposit_method', m)} />
                    </Suspense>
                )}
                {doctors.length > 1 && (
                    <Field label="پزشک" error={form.errors.clinician_id}>
                        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="پزشک">
                            <DoctorChip on={doctor === null} onClick={() => pickDoctor(null)} label="اولین وقت خالی" />
                            {doctors.map((d) => <DoctorChip key={d.id} on={doctor === d.id} onClick={() => pickDoctor(d.id)} label={d.name} color={d.color} />)}
                        </div>
                    </Field>
                )}
                {linked?.window && (
                    <p className="flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-[13px] text-brand-700">
                        <Info size={16} />پنجره درمانی: {faDayShort(linked.window.from)} تا {faDayShort(linked.window.to)}
                    </p>
                )}

                <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                        <button type="button" className="btn-ghost min-h-11" onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label="هفته قبل"><ChevronRight size={18} />قبل</button>
                        <span className="text-[13px] font-medium">{faDayShort(weekStart)} تا {faDayShort(addDays(weekStart, 6))}</span>
                        <button type="button" className="btn-ghost min-h-11" onClick={() => setWeekStart(addDays(weekStart, 7))} aria-label="هفته بعد">بعد<ChevronLeft size={18} /></button>
                    </div>
                    {loading && !week ? (
                        <div className="grid gap-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-12" />)}</div>
                    ) : (
                        <div className={`grid max-h-80 gap-2 overflow-y-auto ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
                            {week?.map((d) => (
                                <div key={d.day} className={`rounded-xl border p-2.5 ${inWindow(d.day) ? 'border-line' : 'border-dashed border-line bg-canvas/50'}`}>
                                    <p className="mb-1.5 flex items-center justify-between text-[13px] font-medium">
                                        {faDay(d.day)}
                                        {!inWindow(d.day) && <span className="text-[12px] font-normal text-warn">خارج از پنجره</span>}
                                    </p>
                                    {d.slots.length ? (
                                        <div className="flex flex-wrap gap-1.5">
                                            {d.slots.map((s) => {
                                                const on = form.data.day === d.day && form.data.start === hhmm(s.start);
                                                return (
                                                    <button key={s.start} type="button" aria-pressed={on} onClick={() => { form.setData((x) => ({ ...x, day: d.day, start: hhmm(s.start), clinician_id: s.clinicianId ?? doctor })); setManual(false); }}
                                                        className={`press min-h-9 rounded-xl border px-2.5 text-[13px] ${on ? 'border-brand-500 bg-brand-600 text-white' : 'border-line hover:border-brand-500'}`}>
                                                        {faTime(s.start)}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <p className="text-[12px] text-faint">{d.reasons[0]?.label ?? 'زمان آزادی نیست.'}</p>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                <button type="button" className="btn-ghost justify-start text-[13px]" onClick={() => setManual(!manual)} aria-expanded={manual}>
                    {manual ? 'بستن ثبت دستی' : 'زمان دیگری لازم است؟ ثبت دستی با ذکر دلیل'}
                </button>
                {manual && (
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="روز" error={form.errors.day}>
                            <JalaliDateInput optional value={form.data.day} onChange={(v) => form.setData('day', v)} maxYear={1410} />
                        </Field>
                        <Field label="ساعت" error={form.errors.start}>
                            <TimeInput optional label="ساعت" value={form.data.start} onChange={(v) => form.setData('start', v)} />
                        </Field>
                    </div>
                )}
                {!manual && (form.errors.day || form.errors.start) && <p className="text-[13px] text-bad" role="alert">{form.errors.day ?? form.errors.start}</p>}
                {form.errors.stage_instance_id && <p className="text-[13px] text-bad" role="alert">{form.errors.stage_instance_id}</p>}
                {needsReason && (
                    <Field label="دلیل ثبت خارج از قانون" error={form.errors.override_reason} hint="در پرونده و گزارش رخدادها ثبت می‌شود.">
                        <input className="input" value={form.data.override_reason} onChange={(e) => form.setData('override_reason', e.target.value)} />
                    </Field>
                )}
                <Field label="یادداشت (اختیاری)">
                    <input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} />
                </Field>
                <div className="flex items-center justify-between gap-2 border-t border-line pt-4">
                    <p className="text-[13px] text-muted">{form.data.day && form.data.start ? <>{faDay(form.data.day)} ساعت {faTime(form.data.start)}{chosenName && <> با {chosenName}</>}</> : 'یک زمان انتخاب کنید.'}</p>
                    <div className="flex gap-2">
                        <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing || !form.data.day || !form.data.start || !form.data.patient_id} onClick={submit}>
                            {form.processing && <Loader2 size={16} className="animate-spin" />}ثبت نوبت
                        </button>
                    </div>
                </div>
            </div>
        </Modal>
    );
}

/** One choice in the doctor row: a pressed chip with the doctor's calendar colour. */
function DoctorChip({ on, onClick, label, color }: { on: boolean; onClick: () => void; label: string; color?: string | null }) {
    return (
        <button type="button" role="radio" aria-checked={on} onClick={onClick}
            className={`press flex min-h-9 items-center gap-1.5 rounded-xl border px-2.5 text-[13px] ${on ? 'border-brand-500 bg-brand-50 font-medium text-brand-700' : 'border-line hover:border-brand-500'}`}>
            {color && <span className="size-2.5 rounded-full" style={{ background: color }} aria-hidden />}
            {label}
        </button>
    );
}
