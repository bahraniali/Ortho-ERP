/**
 * «حضور و غیاب» (decisions/0336): the manager's month of every colleague — worked against expected time, lateness,
 * absence, leave, overtime and days without a clock-out — with each day's punches. A missed punch is added and a
 * wrong one voided, both with a reason (audited); a device without a network sends its USB-drive file here.
 * With Finto as the source the days are Finto's own, so they are read here and corrected in Finto.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useRef, useState } from 'react';
import { Badge, Card, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import TimeInput from '@/Components/TimeInput';
import AppLayout from '@/Layouts/AppLayout';
import { faDayShort, faNum } from '@/lib/format';
import { uploadFile } from '@/lib/http';
import { ChevronDown, Plus, Upload } from '@/lib/icons';
import { DAY_STATES, PUNCH_ORIGINS, type AttendanceSource, type DayState, type PunchOrigin } from '../../../../shared/attendance';
import { duration, MonthSwitch, punchTime, STATE_TONES } from '@/Components/attendance/month';

export interface Punch { id: number; at: string; source: PunchOrigin; voided: boolean; reason: string | null; void_reason: string | null }
export interface Day { day: string; state: DayState; expected_min: number; worked_min: number; late_min: number; overtime_min: number; punches: Punch[] }
export interface PersonMonth { staff_id: number; name: string; expected_min: number; worked_min: number; late_min: number; late_days: number; absent_days: number; leave_days: number; missing_days: number; overtime_min: number; days: Day[] }
export interface Report { month: string; from: string; until: string; grace_min: number; source: AttendanceSource; people: PersonMonth[] }

export default function AttendanceIndex({ report }: { report: Report }) {
    const [open, setOpen] = useState<number | null>(null);
    const [adding, setAdding] = useState<{ staff_id: number; day: string } | null>(null);
    const [voiding, setVoiding] = useState<Punch | null>(null);
    const fromFinto = report.source === 'finto';
    return (
        <AppLayout title="حضور و غیاب">
            <PageHeader
                title="حضور و غیاب"
                subtitle={fromFinto ? 'کارکرد هر روز همان است که فینتو حساب کرده؛ اصلاح‌ها را در فینتو بزنید.' : `تأخیر از ${faNum(report.grace_min)} دقیقه به بعد حساب می‌شود. ورود و خروج جاافتاده یا اشتباه را با دلیل اصلاح کنید.`}
                actions={<><Link href={route('attendance.mine')} className="btn-ghost text-[13px]">حضور من</Link><Link href={route('settings.attendance')} className="btn-ghost text-[13px]">تنظیمات</Link></>}
            />
            <div className="mb-4 flex flex-wrap items-center gap-3">
                <MonthSwitch month={report.month} routeName="attendance.index" />
                {report.source === 'device' && <DeviceFile />}
            </div>
            {!report.people.length ? (
                <EmptyState title="کسی در این ماه نیست.">{fromFinto ? 'افراد فینتو را در تنظیمات به همکاران وصل کنید.' : 'همکاران فعال مطب اینجا می‌آیند.'}</EmptyState>
            ) : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {report.people.map((p) => (
                            <li key={p.staff_id}>
                                <button type="button" className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-start" aria-expanded={open === p.staff_id} onClick={() => setOpen(open === p.staff_id ? null : p.staff_id)}>
                                    <span className="min-w-32 flex-1 font-medium">{p.name}</span>
                                    <Totals p={p} />
                                    <ChevronDown size={16} className={open === p.staff_id ? 'rotate-180' : ''} />
                                </button>
                                {open === p.staff_id && <Days days={p.days} editable={!fromFinto} onAdd={(day) => setAdding({ staff_id: p.staff_id, day })} onVoid={setVoiding} />}
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
            {adding && <AddPunch {...adding} onClose={() => setAdding(null)} />}
            {voiding && <VoidPunch punch={voiding} onClose={() => setVoiding(null)} />}
        </AppLayout>
    );
}

/** A person's month in a line: what a manager reads before opening the days. */
export function Totals({ p }: { p: PersonMonth }) {
    return (
        <span className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
            <span>کارکرد {duration(p.worked_min)} از {duration(p.expected_min)}</span>
            {p.late_days > 0 && <span className="text-warn">تأخیر {faNum(p.late_days)} روز ({duration(p.late_min)})</span>}
            {p.absent_days > 0 && <span className="text-bad">غیبت {faNum(p.absent_days)} روز</span>}
            {p.leave_days > 0 && <span>مرخصی {faNum(p.leave_days)} روز</span>}
            {p.missing_days > 0 && <span className="text-bad">بی‌خروج {faNum(p.missing_days)} روز</span>}
            {p.overtime_min > 0 && <span className="text-ok">اضافه‌کار {duration(p.overtime_min)}</span>}
        </span>
    );
}

/** Each day of a month with its punches; a manager adds or voids from here. */
export function Days({ days, editable, onAdd, onVoid }: { days: Day[]; editable: boolean; onAdd?: (day: string) => void; onVoid?: (p: Punch) => void }) {
    const shown = days.filter((d) => d.state !== 'future' && d.state !== 'before');
    if (!shown.length) return <p className="px-4 pb-3 text-[13px] text-muted">هنوز روزی از این ماه نگذشته است.</p>;
    return (
        <ul className="divide-y divide-line border-t border-line bg-canvas/50">
            {shown.map((d) => (
                <li key={d.day} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-[13px]">
                    <span className="w-28">{faDayShort(d.day)}</span>
                    <Badge tone={STATE_TONES[d.state]}>{DAY_STATES[d.state]}</Badge>
                    {d.expected_min > 0 || d.worked_min > 0 ? <span className="text-muted">{duration(d.worked_min)} از {duration(d.expected_min)}{d.late_min > 0 && ` · تأخیر ${duration(d.late_min)}`}{d.overtime_min > 0 && ` · اضافه ${duration(d.overtime_min)}`}</span> : null}
                    <span className="flex flex-1 flex-wrap justify-end gap-1">
                        {d.punches.map((p) => (
                            <button key={p.id} type="button" disabled={!editable || p.voided} title={[PUNCH_ORIGINS[p.source], p.reason, p.void_reason && `باطل: ${p.void_reason}`].filter(Boolean).join(' · ')} className={`rounded border border-line px-2 py-0.5 ${p.voided ? 'text-muted line-through' : ''} ${p.source === 'manual' ? 'border-brand' : ''}`} onClick={() => onVoid?.(p)}>
                                {punchTime(p.at)}
                            </button>
                        ))}
                        {editable && <button type="button" className="btn-ghost px-2 py-0.5 text-[13px]" aria-label="افزودن ورود یا خروج" onClick={() => onAdd?.(d.day)}><Plus size={14} /></button>}
                    </span>
                </li>
            ))}
        </ul>
    );
}

function AddPunch({ staff_id, day, onClose }: { staff_id: number; day: string; onClose: () => void }) {
    const form = useForm({ staff_id, day, time: '', reason: '' });
    return (
        <Modal open onClose={onClose} title={`ورود یا خروج جاافتاده · ${faDayShort(day)}`}>
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); form.post(route('attendance.punches.store'), { preserveScroll: true, onSuccess: onClose }); }}>
                <Field label="ساعت" error={form.errors.time}><TimeInput value={form.data.time} onChange={(v) => form.setData('time', v)} step={1} invalid={!!form.errors.time} /></Field>
                <Field label="دلیل" error={form.errors.reason}><input className="input" placeholder="انگشت را نخواند" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>
                <div className="flex gap-2"><button type="submit" className="btn-primary" disabled={form.processing}>ثبت</button><button type="button" className="btn-ghost" onClick={onClose}>انصراف</button></div>
            </form>
        </Modal>
    );
}

function VoidPunch({ punch, onClose }: { punch: Punch; onClose: () => void }) {
    const form = useForm({ reason: '' });
    return (
        <Modal open onClose={onClose} title={`باطل کردن ${punchTime(punch.at)}`}>
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); form.post(route('attendance.punches.void', punch.id), { preserveScroll: true, onSuccess: onClose }); }}>
                <p className="text-[13px] text-muted">{PUNCH_ORIGINS[punch.source]}{punch.reason && ` · ${punch.reason}`}. باطل‌شده در کارکرد حساب نمی‌شود ولی دیده می‌ماند.</p>
                <Field label="دلیل" error={form.errors.reason}><input className="input" placeholder="دوبار زده شد" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>
                <div className="flex gap-2"><button type="submit" className="btn-danger" disabled={form.processing}>باطل شود</button><button type="button" className="btn-ghost" onClick={onClose}>انصراف</button></div>
            </form>
        </Modal>
    );
}

/** The device's attlog.dat from a USB drive, for a device without a network; repeats are skipped by the server. */
function DeviceFile() {
    const input = useRef<HTMLInputElement>(null);
    const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
    const send = async (file: File | undefined) => {
        if (!file) return;
        try {
            const r = await uploadFile<{ added: number; unmatched: number; skipped: number }>(route('attendance.file'), file);
            setNote({ tone: 'ok', text: `${faNum(r.added)} ورود و خروج تازه${r.unmatched ? `، ${faNum(r.unmatched)} از شماره‌هایی که هنوز به همکاری وصل نشده‌اند` : ''}${r.skipped ? `، ${faNum(r.skipped)} خط خوانده نشد` : ''}.` });
            router.reload({ only: ['report'] });
        } catch (e) {
            setNote({ tone: 'bad', text: e instanceof Error ? e.message : 'فایل فرستاده نشد.' });
        } finally {
            if (input.current) input.current.value = '';
        }
    };
    return (
        <span className="flex flex-wrap items-center gap-2 text-[13px]">
            <input ref={input} type="file" className="hidden" accept=".dat,.txt" onChange={(e) => send(e.target.files?.[0])} />
            <button type="button" className="btn-ghost text-[13px]" onClick={() => input.current?.click()}><Upload size={16} />فایل فلش دستگاه</button>
            {note && <span className={note.tone === 'ok' ? 'text-ok' : 'text-bad'}>{note.text}</span>}
        </span>
    );
}
