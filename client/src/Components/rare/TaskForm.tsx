/**
 * «کار جدید» (decisions/0150): a front-office task about a patient, or a back-office task about one
 * of the clinic's things, with a category, a role, a due day and a checklist (one line each).
 * Loaded with `lazy()` from the task list, so the daily list never waits for the form.
 * The server checks every id against the session's clinic; this only collects the choice.
 */
import { useForm } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { PatientPicker } from '@/Components/PatientPicker';
import { ChoiceCards, Field } from '@/Components/ui';
import { getJson } from '@/lib/http';

/** The words of the task catalogue, as the server sends them (domain/tasks/catalogue.ts). */
export interface TaskCatalogue {
    kinds: Record<string, string>;
    categories: Record<string, { kind: string; label: string }>;
    subjects: Record<string, string>;
    roles: Record<string, string>;
    /** Clinic actions that close a task when saved (decisions/0153). */
    actions: Record<string, { label: string; patient: boolean }>;
}

/** Subjects picked from the clinic's records rather than named by hand. */
const PICKED = ['supplier', 'item', 'staff'];

export default function TaskForm({ catalogue, onDone }: { catalogue: TaskCatalogue; onDone: () => void }) {
    const form = useForm({ title: '', body: '', kind: 'front', category: null as string | null, role: null as string | null, due_day: '', patient_id: null as number | null, subject_type: null as string | null, subject_id: null as number | null, subject_label: '', checklist: '', done_when: null as string | null });
    const [patientName, setPatientName] = useState('');
    const [records, setRecords] = useState<Array<{ id: number; name: string }>>([]);
    const d = form.data;
    useEffect(() => {
        setRecords([]);
        if (d.subject_type && PICKED.includes(d.subject_type)) getJson<typeof records>(route('tasks.subjects', { type: d.subject_type })).then(setRecords).catch(() => setRecords([]));
    }, [d.subject_type]);
    const categories = Object.entries(catalogue.categories).filter(([, c]) => c.kind === d.kind);
    const setKind = (kind: string) => form.setData((f) => ({ ...f, kind, category: null, patient_id: null, subject_type: null, subject_id: null, done_when: null }));
    return (
        <div className="grid gap-4">
            <Field label="نوع کار"><ChoiceCards columns={2} value={d.kind} onChange={setKind} options={Object.entries(catalogue.kinds).map(([value, label]) => ({ value, label, hint: value === 'front' ? 'دربارهٔ یک بیمار' : 'مالی، اداری، انبار و دستگاه‌ها' }))} /></Field>
            <Field label="عنوان" error={form.errors.title}><input className="input" autoFocus value={d.title} onChange={(e) => form.setData('title', e.target.value)} /></Field>
            <Field label="دسته" error={form.errors.category}><ChoiceCards size="sm" allowEmpty value={d.category} onChange={(v) => form.setData('category', v)} options={categories.map(([value, c]) => ({ value, label: c.label }))} /></Field>
            {d.kind === 'front' ? (
                <Field label="بیمار" error={form.errors.patient_id}>
                    <PatientPicker value={patientName} onPick={(p) => { setPatientName(p.name); form.setData('patient_id', p.id); }} onClear={() => form.setData('patient_id', null)} />
                </Field>
            ) : (
                <>
                    <Field label="دربارهٔ" error={form.errors.subject_type}><ChoiceCards size="sm" allowEmpty value={d.subject_type} onChange={(v) => form.setData((f) => ({ ...f, subject_type: v, subject_id: null }))} options={Object.entries(catalogue.subjects).map(([value, label]) => ({ value, label }))} /></Field>
                    {d.subject_type && PICKED.includes(d.subject_type) && (
                        <Field label={catalogue.subjects[d.subject_type]} error={form.errors.subject_id}>
                            <select className="input" value={d.subject_id ?? ''} onChange={(e) => form.setData('subject_id', e.target.value ? Number(e.target.value) : null)}>
                                <option value="">انتخاب کنید</option>
                                {records.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                            </select>
                        </Field>
                    )}
                    {d.subject_type && !PICKED.includes(d.subject_type) && (
                        <Field label="نام" hint="مثلاً اتوکلاو، حساب بانک ملت یا اجارهٔ مطب" error={form.errors.subject_label}><input className="input" value={d.subject_label} onChange={(e) => form.setData('subject_label', e.target.value)} /></Field>
                    )}
                </>
            )}
            <Field label="برای نقش"><ChoiceCards size="sm" allowEmpty value={d.role} onChange={(v) => form.setData('role', v)} options={Object.entries(catalogue.roles).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="مهلت"><JalaliDateInput optional value={d.due_day} onChange={(v) => form.setData('due_day', v)} maxYear={1410} /></Field>
            <Field label="توضیح"><textarea className="input min-h-16" value={d.body} onChange={(e) => form.setData('body', e.target.value)} /></Field>
            <Field label="با کدام کار خودش بسته شود" hint="«انجام» همان صفحه را باز می‌کند و با ذخیرهٔ آن، این کار بسته می‌شود." error={form.errors.done_when}>
                <ChoiceCards size="sm" allowEmpty value={d.done_when} onChange={(v) => form.setData('done_when', v)} options={Object.entries(catalogue.actions).filter(([, a]) => a.patient === (d.kind === 'front')).map(([value, a]) => ({ value, label: a.label }))} />
            </Field>
            <Field label="چک‌لیست" hint="هر خط یک مورد؛ کار وقتی بسته می‌شود که همه تیک خورده باشند."><textarea className="input min-h-20" value={d.checklist} onChange={(e) => form.setData('checklist', e.target.value)} /></Field>
            <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={onDone}>انصراف</button>
                <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('tasks.store'), { onSuccess: () => { form.reset(); onDone(); } })}>ثبت</button>
            </div>
        </div>
    );
}
