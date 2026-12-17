/**
 * «ارتو» → برنامهٔ مطب (decisions/0032): the office week Ortho.ir offers first-visit slots from
 * (its scheduleConfig): shifts per day, slot length, a daily cap, days off and whether new
 * patients are taken. Ortho.ir derives `availableDays` from the active days.
 */
import { Link, useForm } from '@inertiajs/react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import TimeInput from '@/Components/TimeInput';
import { Card, Field, NumberInput, Toggle } from '@/Components/ui';
import OrthoIrShell, { type OrthoIrFrame, SaveBar } from '@/Components/OrthoIrShell';
import { faDay } from '@/lib/format';
import { toJalali } from '@/lib/jalali';
import { Plus, Trash2, X } from '@/lib/icons';

/** A shift; one at a clinic the doctor works in carries its clinic, which saving keeps. */
interface Shift { id: string; start: string; end: string; label?: string; clinicId?: string; clinicName?: string }
interface Day { day: string; isActive: boolean; shifts: Shift[] }
interface Schedule { weeklySchedule?: Day[]; availableDays?: string[]; shiftStart?: string; shiftEnd?: string; slotDurationMinutes?: number; maxDailyPatients?: number; isAcceptingNewPatients?: boolean; notes?: string; blockedDates?: string[]; photoConsultEnabled?: boolean; depositAmount?: number }

const now = new Date();
/** Days off are ahead: this Persian year and the next. */
const thisJalaliYear = toJalali(now.getFullYear(), now.getMonth() + 1, now.getDate()).jy;

/** The week as stored, or built from the older `availableDays` + one shift (Ortho.ir before weeklySchedule). */
function weekOf(s: Schedule, days: string[]): Day[] {
    return days.map((day) => {
        const saved = s.weeklySchedule?.find((d) => d.day === day);
        if (saved) return { ...saved, shifts: saved.shifts.map((x) => ({ id: x.id, start: x.start, end: x.end, ...(x.label ? { label: x.label } : {}), ...(x.clinicId ? { clinicId: x.clinicId, clinicName: x.clinicName } : {}) })) };
        const on = !!s.availableDays?.includes(day);
        return { day, isActive: on, shifts: on && s.shiftStart && s.shiftEnd ? [{ id: `${day}-1`, start: s.shiftStart, end: s.shiftEnd }] : [] };
    });
}

export default function OrthoIrSchedule({ ortho, schedule, days, from_clinic }: { ortho: OrthoIrFrame; schedule?: Schedule; days?: string[]; from_clinic?: boolean }) {
    return (
        <OrthoIrShell ortho={ortho} title="برنامهٔ مطب در ارتو">
            {from_clinic && (
                // One set of hours for the doctor (decisions/0383): the clinic's hours are the source, this page only shows them.
                <p className="mb-4 rounded-xl bg-subtle px-4 py-3 text-[13px]">
                    شیفت‌های این کلینیک هر چند دقیقه خودکار از{' '}
                    <Link href={route('settings.doctors')} className="font-bold text-brand-700 hover:underline">ساعت کاری پزشک در کلینیک</Link>{' '}
                    و طول ویزیت مشاوره ساخته می‌شوند؛ ساعت‌ها را همان‌جا عوض کنید.
                </p>
            )}
            {schedule && days && <ScheduleForm schedule={schedule} days={days} />}
        </OrthoIrShell>
    );
}

function ScheduleForm({ schedule, days }: { schedule: Schedule; days: string[] }) {
    const form = useForm({
        weeklySchedule: weekOf(schedule, days),
        slotDurationMinutes: String(schedule.slotDurationMinutes ?? 30),
        maxDailyPatients: String(schedule.maxDailyPatients ?? 12),
        isAcceptingNewPatients: schedule.isAcceptingNewPatients ?? true,
        photoConsultEnabled: schedule.photoConsultEnabled ?? true,
        depositAmount: String(schedule.depositAmount ?? 0),
        notes: schedule.notes ?? '',
        blockedDates: schedule.blockedDates ?? [],
    });
    const setDay = (i: number, next: Partial<Day>) => form.setData('weeklySchedule', form.data.weeklySchedule.map((d, j) => (j === i ? { ...d, ...next } : d)));
    const err = (k: string) => (form.errors as Record<string, string>)[k];
    return (
        <div className="grid max-w-3xl gap-5">
            <Card title="روزها و شیفت‌ها" padded={false}>
                <ul className="divide-y divide-line">
                    {form.data.weeklySchedule.map((d, i) => (
                        <li key={d.day} className="flex flex-wrap items-start gap-3 px-4 py-3 sm:px-5">
                            <div className="w-28 pt-1"><Toggle checked={d.isActive} onChange={(v) => setDay(i, { isActive: v, shifts: v && !d.shifts.length ? [{ id: `${d.day}-${Date.now()}`, start: '16:00', end: '20:00' }] : d.shifts })} label={d.day} /></div>
                            {d.isActive && (
                                <div className="grid flex-1 gap-2">
                                    {d.shifts.map((s, k) => (
                                        <div key={s.id} className="flex items-center gap-2">
                                            <TimeInput label="شروع" value={s.start} onChange={(v) => setDay(i, { shifts: d.shifts.map((x, n) => (n === k ? { ...x, start: v } : x)) })} />
                                            <span className="text-muted">تا</span>
                                            <TimeInput label="پایان" value={s.end} onChange={(v) => setDay(i, { shifts: d.shifts.map((x, n) => (n === k ? { ...x, end: v } : x)) })} />
                                            {s.clinicName && <span className="text-[13px] text-muted">{s.clinicName}</span>}
                                            <button type="button" className="btn-ghost" aria-label="حذف شیفت" onClick={() => setDay(i, { shifts: d.shifts.filter((_, n) => n !== k) })}><Trash2 size={16} /></button>
                                        </div>
                                    ))}
                                    {err(`weeklySchedule.${i}.shifts`) && <p className="text-[13px] text-bad">{err(`weeklySchedule.${i}.shifts`)}</p>}
                                    {d.shifts.length < 4 && <button type="button" className="btn-ghost w-fit text-[13px]" onClick={() => setDay(i, { shifts: [...d.shifts, { id: `${d.day}-${Date.now()}`, start: '10:00', end: '13:00' }] })}><Plus size={16} />شیفت دیگر</button>}
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            </Card>
            <Card title="نوبت‌دهی">
                <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="طول هر نوبت (دقیقه)" error={err('slotDurationMinutes')}><NumberInput className="input" value={form.data.slotDurationMinutes} onChange={(e) => form.setData('slotDurationMinutes', e.target.value)} /></Field>
                    <Field label="حداکثر بیمار در روز" error={err('maxDailyPatients')}><NumberInput className="input" value={form.data.maxDailyPatients} onChange={(e) => form.setData('maxDailyPatients', e.target.value)} /></Field>
                    <Field label="بیعانهٔ آنلاین (تومان)" hint="صفر یعنی بدون بیعانه." error={err('depositAmount')}><NumberInput className="input" value={form.data.depositAmount} onChange={(e) => form.setData('depositAmount', e.target.value)} /></Field>
                    <div className="flex flex-wrap gap-5 sm:col-span-3">
                        <Toggle checked={form.data.isAcceptingNewPatients} onChange={(v) => form.setData('isAcceptingNewPatients', v)} label="بیمار تازه می‌پذیرم" />
                        <Toggle checked={form.data.photoConsultEnabled} onChange={(v) => form.setData('photoConsultEnabled', v)} label="مشاورهٔ عکسی" />
                    </div>
                    <Field label="توضیح برای بیمار" error={err('notes')} className="sm:col-span-3"><input className="input" value={form.data.notes} onChange={(e) => form.setData('notes', e.target.value)} /></Field>
                </div>
            </Card>
            <Card title="روزهای تعطیل">
                <div className="flex flex-wrap gap-2">
                    {form.data.blockedDates.length === 0 && <p className="text-muted">روز تعطیلی ثبت نشده است.</p>}
                    {form.data.blockedDates.map((d) => (
                        <span key={d} className="inline-flex items-center gap-1 rounded-full bg-canvas px-3 py-1 text-[13px]">
                            {faDay(d)}
                            <button type="button" aria-label="برداشتن" onClick={() => form.setData('blockedDates', form.data.blockedDates.filter((x) => x !== d))}><X size={14} /></button>
                        </span>
                    ))}
                </div>
                <div className="mt-3"><Field label="افزودن روز تعطیل"><JalaliDateInput optional value="" minYear={thisJalaliYear} maxYear={thisJalaliYear + 1} onChange={(iso) => iso && !form.data.blockedDates.includes(iso) && form.setData('blockedDates', [...form.data.blockedDates, iso].sort())} /></Field></div>
            </Card>
            <SaveBar error={err('ortho_ir')} busy={form.processing} onSave={() => form.put(route('ortho_ir.schedule.update'), { preserveScroll: true })} />
        </div>
    );
}
