/**
 * Settings → «فرم‌های مطب» (decisions/0331): the clinic builds its own forms (a consent, a questionnaire, a
 * satisfaction form) from the kinds of question in shared/forms.ts, then sends them from a patient's record or fills
 * them at the desk on a tablet. A form is switched off, never deleted; a copy already given keeps its questions.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Field, Modal, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faNum } from '@/lib/format';
import { ArrowDown, ArrowUp, Forms as FormsIcon, Pencil, Plus, Trash2 } from '@/lib/icons';
import type { FormField, FormFieldType } from '../../../../shared/forms';

interface ClinicForm { id: number; title: string; intro: string | null; fields: FormField[]; is_active: boolean; filled: number }
interface Props { forms: ClinicForm[]; types: Record<FormFieldType, string>; with_options: FormFieldType[] }

/** A question as the editor holds it: options as one line each, so a clinic types them as a list. */
interface Draft { key?: string; type: FormFieldType; label: string; hint: string; required: boolean; options: string }

const toDraft = (f: FormField): Draft => ({ key: f.key, type: f.type, label: f.label, hint: f.hint ?? '', required: f.required, options: (f.options ?? []).join('\n') });
const blank = (): Draft => ({ type: 'short_text', label: '', hint: '', required: false, options: '' });

export default function Forms({ forms, types, with_options }: Props) {
    const [editing, setEditing] = useState<ClinicForm | 'new' | null>(null);
    return (
        <AppLayout title="فرم‌های مطب">
            <PageHeader title="فرم‌های مطب" subtitle="فرم‌های خود مطب، مثل رضایت‌نامهٔ خاص، پرسش‌نامه یا فرم رضایت از درمان. از پروندهٔ بیمار با لینک فرستاده یا در مطب روی تبلت پر و امضا می‌شوند."
                actions={<button type="button" className="btn-primary" onClick={() => setEditing('new')}><Plus size={18} />فرم تازه</button>} />
            {!forms.length ? (
                <Card><EmptyState title="هنوز فرمی ساخته نشده است.">فرم را با پرسش‌های متن، بله و خیر، گزینه، تاریخ، عدد و امضا بسازید.</EmptyState></Card>
            ) : (
                <div className="grid gap-3 md:grid-cols-2">
                    {forms.map((f) => (
                        <Card key={f.id}>
                            <div className="flex items-start gap-3">
                                <FormsIcon size={20} className="mt-0.5 shrink-0 text-brand-700" />
                                <div className="min-w-0 flex-1">
                                    <p className="flex flex-wrap items-center gap-2 font-semibold">{f.title}{!f.is_active && <Badge>خاموش</Badge>}</p>
                                    <p className="mt-1 text-[13px] text-muted">{faNum(f.fields.length)} پرسش · {faNum(f.filled)} بار پر شده</p>
                                </div>
                                <button type="button" className="btn-ghost text-[13px]" onClick={() => setEditing(f)}><Pencil size={16} />ویرایش</button>
                            </div>
                        </Card>
                    ))}
                </div>
            )}
            {editing && <Editor form={editing === 'new' ? null : editing} types={types} withOptions={with_options} onClose={() => setEditing(null)} />}
        </AppLayout>
    );
}

function Editor({ form: saved, types, withOptions, onClose }: { form: ClinicForm | null; types: Props['types']; withOptions: FormFieldType[]; onClose: () => void }) {
    const form = useForm({ title: saved?.title ?? '', intro: saved?.intro ?? '', is_active: saved?.is_active ?? true, fields: saved ? saved.fields.map(toDraft) : [blank()] });
    const setField = (i: number, patch: Partial<Draft>) => form.setData('fields', form.data.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));
    const move = (i: number, by: -1 | 1) => {
        const next = [...form.data.fields];
        [next[i], next[i + by]] = [next[i + by]!, next[i]!];
        form.setData('fields', next);
    };
    const err = (path: string) => (form.errors as Record<string, string | undefined>)[path];
    const submit = () => {
        form.transform((d) => ({ ...d, fields: d.fields.map((f) => ({ key: f.key, type: f.type, label: f.label, hint: f.hint, required: f.required, options: withOptions.includes(f.type) ? f.options.split('\n').map((o) => o.trim()).filter(Boolean) : undefined })) }));
        const opts = { preserveScroll: true, onSuccess: onClose };
        if (saved) form.put(route('settings.forms.update', saved.id), opts);
        else form.post(route('settings.forms.store'), opts);
    };
    return (
        <Modal open onClose={onClose} title={saved ? `ویرایش «${saved.title}»` : 'فرم تازه'} wide>
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
                <Field label="نام فرم" error={form.errors.title}><input className="input" value={form.data.title} onChange={(e) => form.setData('title', e.target.value)} /></Field>
                <Field label="توضیح بالای فرم" hint="بیمار پیش از پرسش‌ها می‌بیند (اختیاری)." error={form.errors.intro}><textarea className="input min-h-16" value={form.data.intro} onChange={(e) => form.setData('intro', e.target.value)} /></Field>
                {saved && <Toggle checked={form.data.is_active} onChange={(v) => form.setData('is_active', v)} label="فرم روشن است و از پرونده فرستاده می‌شود" />}
                <fieldset className="grid gap-3">
                    <legend className="mb-2 text-[13px] font-medium">پرسش‌ها</legend>
                    {err('fields') && <p role="alert" className="text-[13px] text-bad">{err('fields')}</p>}
                    {form.data.fields.map((f, i) => (
                        <div key={i} className="grid gap-2 rounded-xl border border-line p-3">
                            <div className="grid gap-2 sm:grid-cols-[1fr_12rem]">
                                <Field label={`پرسش ${faNum(i + 1)}`} error={err(`fields.${i}.label`)}><input className="input" value={f.label} onChange={(e) => setField(i, { label: e.target.value })} /></Field>
                                <Field label="نوع" error={err(`fields.${i}.type`)}>
                                    <select className="input" value={f.type} onChange={(e) => setField(i, { type: e.target.value as FormFieldType })}>
                                        {(Object.keys(types) as FormFieldType[]).map((t) => <option key={t} value={t}>{types[t]}</option>)}
                                    </select>
                                </Field>
                            </div>
                            {withOptions.includes(f.type) && (
                                <Field label="گزینه‌ها" hint="هر گزینه در یک خط." error={err(`fields.${i}.options`)}><textarea className="input min-h-20" value={f.options} onChange={(e) => setField(i, { options: e.target.value })} /></Field>
                            )}
                            <Field label="راهنما زیر پرسش (اختیاری)"><input className="input" value={f.hint} onChange={(e) => setField(i, { hint: e.target.value })} /></Field>
                            <div className="flex flex-wrap items-center gap-2">
                                <Toggle checked={f.required} onChange={(v) => setField(i, { required: v })} label="پاسخ لازم است" />
                                <span className="flex-1" />
                                <button type="button" className="btn-ghost px-2" aria-label="بالاتر" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
                                <button type="button" className="btn-ghost px-2" aria-label="پایین‌تر" disabled={i === form.data.fields.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
                                <button type="button" className="btn-ghost px-2 text-bad" aria-label="برداشتن پرسش" disabled={form.data.fields.length === 1} onClick={() => form.setData('fields', form.data.fields.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                            </div>
                        </div>
                    ))}
                    <button type="button" className="btn-secondary justify-self-start" onClick={() => form.setData('fields', [...form.data.fields, blank()])}><Plus size={18} />پرسش تازه</button>
                </fieldset>
                {saved && saved.filled > 0 && <p className="text-[12px] text-faint">فرم‌هایی که پیش‌تر پر شده‌اند پرسش‌های خودشان را نگه می‌دارند.</p>}
                <div className="flex gap-2">
                    <button type="submit" className="btn-primary" disabled={form.processing}>ذخیره</button>
                    <button type="button" className="btn-ghost" onClick={onClose}>انصراف</button>
                </div>
            </form>
        </Modal>
    );
}
