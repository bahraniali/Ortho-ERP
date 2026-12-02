/**
 * «دستورهای درمان» on the patient page (decisions/0020): the doctor's own instructions for this
 * patient, written by hand or added from the advice of the patient's treatments (decisions/0289).
 * When the patient is in the app they read the same list under «درمان»; a save is sent
 * to the app first and fails whole if the app cannot be reached.
 */
import { router, usePage } from '@inertiajs/react';
import { useState } from 'react';
import { Card, Field, Modal } from '@/Components/ui';
import { ArrowDown, ArrowUp, ClipboardText, Loader2, Pencil, Plus, Trash2 } from '@/lib/icons';
import type { SharedProps } from '@/types';

export type Instruction = { title: string; body: string };
/** An advice of one of the patient's treatments; `group` is the treatment's name. */
export type InstructionTemplate = Instruction & { id: number; group: string };

const MAX = 20;

export default function PatientInstructions({ patientId, instructions, templates, inApp, canEdit }: { patientId: number; instructions: Instruction[]; templates: InstructionTemplate[]; inApp: boolean; canEdit: boolean }) {
    const [editing, setEditing] = useState(false);
    const title = <span className="flex items-center gap-2"><ClipboardText size={16} />دستورهای درمان</span>;
    return (
        <Card title={title} actions={canEdit && <button type="button" className="btn-ghost text-[13px]" onClick={() => setEditing(true)}><Pencil size={16} />ویرایش</button>} padded={false}>
            {instructions.length ? (
                <ul className="divide-y divide-line">
                    {instructions.map((x, i) => (
                        <li key={i} className="px-4 py-3 text-[13px]">
                            <p className="font-medium">{x.title}</p>
                            <p className="mt-0.5 whitespace-pre-line text-muted">{x.body}</p>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="px-4 py-4 text-[13px] text-muted">دستوری ثبت نشده است.</p>
            )}
            <p className="border-t border-line px-4 py-2 text-[12px] text-faint">{inApp ? 'بیمار همین فهرست را در بخش «درمان» اپلیکیشن می‌بیند.' : 'وقتی بیمار به اپلیکیشن وصل شود، همین فهرست را در اپلیکیشن می‌بیند.'}</p>
            {editing && <Editor patientId={patientId} initial={instructions} templates={templates} inApp={inApp} onClose={() => setEditing(false)} />}
        </Card>
    );
}

function Editor({ patientId, initial, templates, inApp, onClose }: { patientId: number; initial: Instruction[]; templates: InstructionTemplate[]; inApp: boolean; onClose: () => void }) {
    const { errors } = usePage<SharedProps>().props;
    const [list, setList] = useState<Instruction[]>(initial);
    const [busy, setBusy] = useState(false);
    const update = (i: number, patch: Partial<Instruction>) => setList(list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const move = (i: number, by: -1 | 1) => {
        const next = [...list];
        [next[i], next[i + by]] = [next[i + by], next[i]];
        setList(next);
    };
    const add = (x: Instruction) => list.length < MAX && setList([...list, x]);
    const save = () =>
        router.put(route('patients.instructions.update', patientId), { instructions: list }, { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false), onSuccess: onClose });
    const firstError = Object.entries(errors).find(([k]) => k === '_' || k.startsWith('instructions'))?.[1];
    return (
        <Modal open onClose={onClose} title="دستورهای درمان" wide>
            <div className="grid gap-4">
                {list.map((x, i) => (
                    <div key={i} className="grid gap-2 rounded-xl border border-line p-3">
                        <div className="flex items-center gap-1">
                            <input className="input flex-1" aria-label="عنوان" maxLength={120} placeholder="عنوان" value={x.title} onChange={(e) => update(i, { title: e.target.value })} />
                            <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label="بالاتر" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
                            <button type="button" className="btn-ghost min-h-10 min-w-10" aria-label="پایین‌تر" disabled={i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
                            <button type="button" className="btn-ghost min-h-10 min-w-10 text-bad" aria-label="حذف" onClick={() => setList(list.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
                        </div>
                        <textarea className="input min-h-20" aria-label="متن دستور" maxLength={4000} placeholder="متن دستور، همان‌طور که بیمار باید بخواند" value={x.body} onChange={(e) => update(i, { body: e.target.value })} />
                    </div>
                ))}
                {!list.length && <p className="text-[13px] text-muted">فهرست خالی است؛ از توصیه‌های درمان اضافه کنید یا دستور تازه بنویسید.</p>}
                <div className="flex flex-wrap items-end gap-2">
                    {templates.length > 0 && (
                        <Field label="افزودن از توصیه‌های درمان" className="min-w-56 flex-1">
                            <select className="input" value="" disabled={list.length >= MAX} onChange={(e) => { const t = templates.find((x) => x.id === Number(e.target.value)); if (t) add({ title: t.title, body: t.body }); }}>
                                <option value="">انتخاب توصیه…</option>
                                {templates.map((t) => <option key={t.id} value={t.id}>{t.group}: {t.title}</option>)}
                            </select>
                        </Field>
                    )}
                    <button type="button" className="btn-secondary" disabled={list.length >= MAX} onClick={() => add({ title: '', body: '' })}><Plus size={16} />دستور تازه</button>
                </div>
                {firstError && <p role="alert" className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{firstError}</p>}
                <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
                    {inApp && <span className="ml-auto text-[12px] text-faint">پس از ذخیره، به گوشی بیمار اعلان می‌رود.</span>}
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={busy} onClick={save}>{busy && <Loader2 size={16} className="animate-spin" />}ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}
