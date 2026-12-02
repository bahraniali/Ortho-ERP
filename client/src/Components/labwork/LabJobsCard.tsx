/**
 * «کار لابراتوار» on the patient page (decisions/0203): the patient's lab jobs with their status and
 * next steps, the order slip to print, and a sheet to record a new job: the lab and its price line,
 * the treatment it belongs to, the teeth on the arch, the shade and a note.
 * Its own file, loaded with the treatments tab only.
 */
import { Link, useForm } from '@inertiajs/react';
import { useState } from 'react';
import MoneyInput from '@/Components/MoneyInput';
import ToothPicker from '@/Components/clinical/ToothPicker';
import { Badge, Card, ChoiceCards, Field, Modal, StatusDot } from '@/Components/ui';
import { faDate, faNum, money } from '@/lib/format';
import { Plus, Printer } from '@/lib/icons';
import type { TreatmentOption } from '@/Components/services/treatmentLinks';
import JobBilling from './JobBilling';
import JobSteps from './JobSteps';
import type { LabJob, LabOption } from './types';

/** The tone of each status's dot. */
export const JOB_TONE: Record<string, 'brand' | 'ok' | 'warn' | 'idle'> = { ready: 'warn', sent: 'brand', received: 'ok', try_in: 'brand', delivered: 'ok', remade: 'idle', cancelled: 'idle' };

/** Inputs: the patient, their jobs, the labs to send to and the patient's active treatments. */
export default function LabJobsCard({ patientId, jobs, labs, treatments }: { patientId: number; jobs: LabJob[]; labs: LabOption[]; treatments: TreatmentOption[] }) {
    const [adding, setAdding] = useState(false);
    return (
        <Card title="کار لابراتوار" padded={false} actions={labs.length > 0 && <button type="button" className="btn-ghost text-[13px]" onClick={() => setAdding(true)}><Plus size={16} />کار تازه</button>}>
            {jobs.length ? (
                <ul className="divide-y divide-line">
                    {jobs.map((j) => <JobLine key={j.id} job={j} />)}
                </ul>
            ) : (
                <p className="px-5 py-6 text-center text-[13px] text-muted">{labs.length ? 'کاری به لابراتوار نرفته است.' : 'اول در «تنظیمات ← لابراتوارهای همکار» لابراتوار و قیمت‌هایش را وارد کنید.'}</p>
            )}
            {adding && <NewJob patientId={patientId} labs={labs} treatments={treatments} onClose={() => setAdding(false)} />}
        </Card>
    );
}

/** One job: what, where, status and due day, then its steps and slip. */
export function JobLine({ job, withPatient = false }: { job: LabJob; withPatient?: boolean }) {
    return (
        <li className="grid gap-2 px-5 py-3 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
                <Link href={route('labwork.show', job.id)} className="min-w-0 flex-1 hover:text-brand-700">
                    {withPatient && <span className="font-medium">{job.patient.name} · </span>}
                    <span className="font-medium">{job.title}</span>
                    {job.teeth.length > 0 && <span className="text-muted"> · دندان {job.teeth.map((t) => faNum(t)).join('، ')}</span>}
                    <span className="block text-muted">{job.lab.name}{job.treatment ? ` · ${job.treatment.service}` : ''}{job.due_on && job.status === 'sent' ? ` · تحویل ${faDate(job.due_on)}` : ''}</span>
                </Link>
                {job.late && <Badge tone="warn">دیرکرد</Badge>}
                {job.remake_of && <Badge>بازسازی</Badge>}
                <StatusDot tone={JOB_TONE[job.status] ?? 'idle'}>{job.status_label}</StatusDot>
            </div>
            <JobBilling billing={job.billing} />
            <div className="flex flex-wrap items-center gap-2">
                <JobSteps job={job} />
                <a href={route('labwork.slip', job.id)} target="_blank" rel="noreferrer" className="btn-ghost min-h-9 text-[12px] ms-auto"><Printer size={14} />برگهٔ سفارش</a>
            </div>
        </li>
    );
}

/**
 * The work a treatment's page names (decisions/0211), when its lab is still on offer here: the lab, and the
 * price line when that lab still lists it. Nothing when the treatment names none.
 */
function labWorkOf(t: TreatmentOption | undefined, labs: LabOption[]): { lab_id: number | null; price_id: number | null } {
    const lab = labs.find((l) => l.id === t?.lab.lab_id);
    if (!lab) return { lab_id: null, price_id: null };
    return { lab_id: lab.id, price_id: lab.prices.some((p) => p.id === t!.lab.price_id) ? t!.lab.price_id : null };
}

function NewJob({ patientId, labs, treatments, onClose }: { patientId: number; labs: LabOption[]; treatments: TreatmentOption[]; onClose: () => void }) {
    const only = treatments.length === 1 ? treatments[0] : undefined;
    const start = labWorkOf(only, labs);
    const form = useForm({ lab_id: start.lab_id ?? (labs.length === 1 ? labs[0].id : null), price_id: start.price_id, treatment_id: only?.id ?? (null as number | null), title: '', teeth: [] as number[], shade: '', note: '', cost: null as number | null });
    // Picking a treatment brings its usual lab and work, unless a lab was already chosen by hand.
    const pickTreatment = (id: number | null) => {
        const work = labWorkOf(treatments.find((t) => t.id === id), labs);
        form.setData((d) => ({ ...d, treatment_id: id, ...(work.lab_id && (d.lab_id === null || d.lab_id === start.lab_id) ? { ...work, cost: null } : {}) }));
    };
    const lab = labs.find((l) => l.id === form.data.lab_id);
    const price = lab?.prices.find((p) => p.id === form.data.price_id);
    const errors = form.errors as Record<string, string>;
    return (
        <Modal open onClose={onClose} title="کار لابراتوار تازه" wide>
            <div className="grid gap-4">
                <Field label="لابراتوار" error={errors.lab_id}>
                    <ChoiceCards size="sm" columns={3} value={form.data.lab_id} onChange={(v) => form.setData((d) => ({ ...d, lab_id: v, price_id: null, cost: null }))} options={labs.map((l) => ({ value: l.id, label: l.name }))} />
                </Field>
                {lab && lab.prices.length > 0 && (
                    <Field label="کار از فهرست قیمت" error={errors.price_id}>
                        <ChoiceCards size="sm" columns={2} allowEmpty value={form.data.price_id} onChange={(v) => form.setData((d) => ({ ...d, price_id: v, cost: null }))} options={lab.prices.map((p) => ({ value: p.id, label: p.name, hint: money(p.price) }))} />
                    </Field>
                )}
                {!price && <Field label="عنوان کار" error={errors.title}><input className="input" placeholder="مثلاً روکش PFM" value={form.data.title} onChange={(e) => form.setData('title', e.target.value)} /></Field>}
                {treatments.length > 0 && (
                    <Field label="درمان" error={errors.treatment_id}>
                        <select className="input" value={form.data.treatment_id ?? ''} onChange={(e) => pickTreatment(e.target.value ? Number(e.target.value) : null)}>
                            <option value="">بدون درمان مشخص</option>
                            {treatments.map((t) => <option key={t.id} value={t.id}>{t.service}</option>)}
                        </select>
                    </Field>
                )}
                <ToothPicker label="دندان‌ها" value={form.data.teeth} onChange={(v) => form.setData('teeth', v)} />
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="رنگ (اختیاری)" error={errors.shade}><input className="input ltr" placeholder="A2" value={form.data.shade} onChange={(e) => form.setData('shade', e.target.value)} /></Field>
                    <Field label="هزینهٔ لابراتوار" hint={price ? 'از فهرست قیمت؛ برای این کار تغییر دهید.' : undefined} error={errors.cost}>
                        <MoneyInput value={form.data.cost ?? price?.price ?? 0} onChange={(v) => form.setData('cost', v)} />
                    </Field>
                </div>
                <Field label="توضیح برای لابراتوار (اختیاری)" error={errors.note}><textarea className="input min-h-20" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} maxLength={1000} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.lab_id} onClick={() => form.post(route('labwork.store', patientId), { preserveScroll: true, onSuccess: onClose })}>ثبت، آمادهٔ ارسال</button>
                </div>
            </div>
        </Modal>
    );
}
