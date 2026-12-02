/**
 * The next steps of a lab job (decisions/0203) as buttons; a step that needs words (sending back for
 * adjustment, a remake) or a choice (the due day, the lab paying for a remake) opens a small sheet.
 * When the patient still owes money the server answers with a warning, and the sheet asks to confirm
 * before sending anyway (owner 2026-11-01: warn, never block).
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Field, Modal, Toggle } from '@/Components/ui';
import { AlertTriangle } from '@/lib/icons';
import type { LabJob } from './types';

const LABEL: Record<string, string> = { sent: 'ارسال به لابراتوار', received: 'رسید', try_in: 'امتحان روی بیمار', delivered: 'تحویل به بیمار', remake: 'بازسازی', cancelled: 'لغو' };

/** Inputs: the job. Each button posts one step; the page reloads with the new status. */
export default function JobSteps({ job }: { job: LabJob }) {
    const [step, setStep] = useState<string | null>(null);
    // With a planned next round (decisions/0290) going back is the plan, not a fix: «ارسال برای <next round>».
    const nextRound = job.plan.length && job.round + 1 < job.plan.length ? job.plan[job.round + 1].name : null;
    const label = (to: string) => (to === 'sent' && job.status === 'try_in' ? (nextRound ? `ارسال برای ${nextRound}` : 'برگشت برای اصلاح') : LABEL[to] ?? to);
    return (
        <span className="flex flex-wrap gap-1">
            {job.next.map((to) => (
                <button key={to} type="button" className={`${to === 'remake' || to === 'cancelled' ? 'btn-ghost' : 'btn-secondary'} min-h-9 text-[12px]`} onClick={() => setStep(to)}>{label(to)}</button>
            ))}
            {step && <StepSheet job={job} to={step} title={label(step)} onClose={() => setStep(null)} />}
        </span>
    );
}

function StepSheet({ job, to, title, onClose }: { job: LabJob; to: string; title: string; onClose: () => void }) {
    const form = useForm({ to, note: '', due_on: '', confirm_unpaid: false, lab_pays: true });
    const errors = form.errors as Record<string, string>;
    const planned = job.plan.length > 0 && job.round + 1 < job.plan.length;
    const needsNote = to === 'remake' || (to === 'sent' && job.status === 'try_in' && !planned);
    form.transform((d) => ({ ...d, due_on: d.due_on || null }));
    const submit = () => form.post(route('labwork.move', job.id), { preserveScroll: true, onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title={`${title}: ${job.title}`}>
            <div className="grid gap-4">
                {to === 'sent' && <Field label="تاریخ تحویل از لابراتوار (اختیاری)" hint="خالی بماند تا از زمان معمول این کار حساب شود." error={errors.due_on}><JalaliDateInput optional value={form.data.due_on} onChange={(v) => form.setData('due_on', v)} maxYear={1410} /></Field>}
                {(needsNote || to === 'cancelled' || (to === 'sent' && job.status === 'try_in')) && (
                    <Field label={to === 'remake' ? 'دلیل بازسازی' : to === 'cancelled' ? 'دلیل (اختیاری)' : needsNote ? 'چه چیزی باید اصلاح شود؟' : 'یادداشت برای لابراتوار (اختیاری)'} error={errors.note}>
                        <input className="input" autoFocus value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} maxLength={300} />
                    </Field>
                )}
                {to === 'remake' && <Toggle checked={form.data.lab_pays} onChange={(v) => form.setData('lab_pays', v)} label="هزینهٔ بازسازی با لابراتوار است" />}
                {errors.confirm_unpaid && (
                    <div className="grid gap-2 rounded-xl border border-warn/40 bg-warn/5 p-3 text-[13px]">
                        <p className="flex items-start gap-2"><AlertTriangle size={16} className="mt-1 shrink-0 text-warn" />{errors.confirm_unpaid}</p>
                        <Toggle checked={form.data.confirm_unpaid} onChange={(v) => form.setData('confirm_unpaid', v)} label="با وجود بدهی ارسال شود" />
                    </div>
                )}
                {errors.to && <p className="text-[13px] text-bad">{errors.to}</p>}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || (needsNote && !form.data.note.trim())} onClick={submit}>{title}</button>
                </div>
            </div>
        </Modal>
    );
}
