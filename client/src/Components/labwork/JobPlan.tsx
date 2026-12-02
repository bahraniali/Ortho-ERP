/**
 * A lab job's rounds on its page (decisions/0290): the try-ins planned from the treatment's lab work, then
 * «تحویل», with the one at the lab marked; and «تغییر برنامه» for this patient alone (owner 2026-11-09: an
 * extra try-in, a later date), which never changes the treatment's own work.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Field, Modal, NumberInput, Toggle } from '@/Components/ui';
import { faNum } from '@/lib/format';
import { Plus, Trash2 } from '@/lib/icons';
import type { LabJob } from './types';

const OPEN = ['ready', 'sent', 'received', 'try_in'];

/** Inputs: the job. Shows its rounds, and the editor while the job is open. */
export default function JobPlan({ job }: { job: LabJob }) {
    const [editing, setEditing] = useState(false);
    const open = OPEN.includes(job.status);
    return (
        <div className="mt-4 grid gap-2 text-[13px]">
            <div className="flex items-center justify-between gap-2">
                <p className="font-medium">مراحل رفت‌وبرگشت</p>
                {open && <button type="button" className="btn-ghost min-h-9 text-[12px]" onClick={() => setEditing(true)}>تغییر برنامه</button>}
            </div>
            {job.plan.length ? (
                <ol className="flex flex-wrap items-center gap-1">
                    {job.plan.map((p, i) => (
                        <li key={i} className={`rounded-full border px-2 py-0.5 ${i === job.round ? 'border-brand-600 font-medium text-brand-700' : i < job.round ? 'border-line text-faint line-through' : 'border-line'}`}>
                            {p.name}{p.optional ? ' (اختیاری)' : ''}{p.days ? ` · ${faNum(p.days)} روز` : ''}
                        </li>
                    ))}
                </ol>
            ) : <p className="text-muted">یک رفت‌وبرگشت؛ مرحلهٔ امتحانی برنامه‌ریزی نشده.</p>}
            {editing && <PlanSheet job={job} onClose={() => setEditing(false)} />}
        </div>
    );
}

function PlanSheet({ job, onClose }: { job: LabJob; onClose: () => void }) {
    const tries = job.plan.slice(0, -1);
    const form = useForm({
        steps: tries.map((p) => ({ name: p.name, days: p.days ?? 5, optional: p.optional })),
        final_days: job.plan.length ? job.plan[job.plan.length - 1].days : null as number | null,
        due_on: job.due_on ?? '',
    });
    const errors = form.errors as Record<string, string>;
    form.transform((d) => ({ ...d, due_on: d.due_on || null }));
    const setStep = (i: number, patch: Partial<{ name: string; days: number; optional: boolean }>) => form.setData('steps', form.data.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    const submit = () => form.put(route('labwork.plan', job.id), { preserveScroll: true, onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title={`برنامهٔ ${job.title} برای این بیمار`}>
            <div className="grid gap-4">
                <Field label="مراحل امتحان" error={Object.entries(errors).find(([k]) => k.startsWith('steps'))?.[1]}>
                    <ol className="grid gap-2">
                        {form.data.steps.map((s, i) => (
                            <li key={i} className="flex flex-wrap items-center gap-2">
                                <input className="input min-w-0 flex-1" aria-label="نام مرحله" value={s.name} onChange={(e) => setStep(i, { name: e.target.value })} />
                                <NumberInput className="input w-20" aria-label="روز" value={s.days} onChange={(e) => setStep(i, { days: Math.max(1, Number(e.target.value || 1)) })} />
                                <Toggle checked={s.optional} onChange={(optional) => setStep(i, { optional })} label="اختیاری" />
                                <button type="button" className="btn-ghost min-h-10 px-2 text-bad" aria-label="حذف مرحله" onClick={() => form.setData('steps', form.data.steps.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                            </li>
                        ))}
                    </ol>
                    <button type="button" className="btn-ghost mt-1 text-[13px]" onClick={() => form.setData('steps', [...form.data.steps, { name: 'امتحان', days: 5, optional: false }])}><Plus size={16} />امتحان دیگر</button>
                </Field>
                <Field label="روزهای تحویل" hint="خالی: زمان معمول این کار در فهرست قیمت لابراتوار." error={errors.final_days}>
                    <NumberInput className="input w-24" value={form.data.final_days ?? ''} onChange={(e) => form.setData('final_days', e.target.value ? Math.max(1, Number(e.target.value)) : null)} />
                </Field>
                <Field label="تاریخ تحویل از لابراتوار" hint="برای دیرتر کردن موعد همین رفت‌وبرگشت." error={errors.due_on}>
                    <JalaliDateInput optional value={form.data.due_on} onChange={(v) => form.setData('due_on', v)} maxYear={1410} />
                </Field>
                {errors.job && <p className="text-bad">{errors.job}</p>}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={submit}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
