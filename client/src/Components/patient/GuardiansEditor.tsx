/**
 * «همراهان و سرپرست» on the patient's edit page (decisions/0200): moved off the record's summary at the
 * owner's ask (2026-11-01). Each companion has a mobile, a relation and what they may do: get the clinic's
 * messages (when the patient has no mobile), book and pay in the portal, sign as legal guardian, and be
 * the first called. One primary per patient; the server unmarks the others.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import CallButton from '@/Components/CallButton';
import { Badge, Card, Field, Toggle } from '@/Components/ui';
import { ask } from '@/lib/confirm';
import { toLatinDigits } from '@/lib/format';
import { Pencil, Plus, Trash2, Users } from '@/lib/icons';

export interface Guardian { id: number; name: string; mobile: string; relation: string | null; can_book: number | boolean; can_pay: number | boolean; receives_messages: number | boolean; is_legal: number | boolean; is_primary: number | boolean }

const RIGHTS = [
    { key: 'receives_messages', label: 'پیام‌های مطب برایش برود', hint: 'وقتی بیمار موبایل ندارد' },
    { key: 'can_book', label: 'نوبت بگیرد' },
    { key: 'can_pay', label: 'پرداخت کند' },
    { key: 'is_legal', label: 'ولی قانونی', hint: 'در قرارداد نام برده می‌شود' },
    { key: 'is_primary', label: 'همراه اصلی', hint: 'اول با او تماس گرفته می‌شود' },
] as const;
type Right = (typeof RIGHTS)[number]['key'];

const empty = { name: '', mobile: '', relation: '', can_book: true, can_pay: true, receives_messages: true, is_legal: false, is_primary: false };

/** The list with add, edit and remove. Input: the patient id and their companions. */
export default function GuardiansEditor({ patientId, guardians }: { patientId: number; guardians: Guardian[] }) {
    const [editing, setEditing] = useState<Guardian | 'new' | null>(null);
    return (
        <Card className="max-w-3xl" title={<span className="flex items-center gap-2"><Users size={16} />همراهان و سرپرست</span>} padded={false}
            actions={editing === null && <button type="button" className="btn-ghost text-[13px]" onClick={() => setEditing('new')}><Plus size={16} />افزودن</button>}>
            {editing && <GuardianForm patientId={patientId} guardian={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
            {guardians.length ? (
                <ul className="divide-y divide-line">
                    {guardians.map((g) => (
                        <li key={g.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]">
                            <span className="min-w-0 flex-1">
                                <span className="font-medium">{g.name}</span>{g.relation && <span className="text-muted"> ({g.relation})</span>}
                                <span className="mt-1 flex flex-wrap gap-1">
                                    {!!g.is_primary && <Badge tone="brand">همراه اصلی</Badge>}
                                    {!!g.is_legal && <Badge tone="brand">ولی قانونی</Badge>}
                                    {!!g.receives_messages && <Badge>پیام</Badge>}
                                    {!!g.can_book && <Badge>نوبت</Badge>}
                                    {!!g.can_pay && <Badge>پرداخت</Badge>}
                                </span>
                            </span>
                            <CallButton number={g.mobile} patientId={patientId} className="text-muted" />
                            <button type="button" className="btn-ghost min-h-9" aria-label={`ویرایش ${g.name}`} onClick={() => setEditing(g)}><Pencil size={15} /></button>
                            <button type="button" className="btn-ghost min-h-9 text-bad" aria-label={`حذف ${g.name}`} onClick={async () => (await ask(`${g.name} از همراهان حذف شود؟`)) && router.delete(route('patients.guardians.destroy', [patientId, g.id]), { preserveScroll: true })}>
                                <Trash2 size={15} />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : (
                !editing && <p className="px-5 py-6 text-center text-muted">همراهی ثبت نشده است.</p>
            )}
        </Card>
    );
}

function GuardianForm({ patientId, guardian, onDone }: { patientId: number; guardian: Guardian | null; onDone: () => void }) {
    const form = useForm(guardian ? { name: guardian.name, mobile: guardian.mobile, relation: guardian.relation ?? '', ...Object.fromEntries(RIGHTS.map((r) => [r.key, !!guardian[r.key]])) } as typeof empty : empty);
    const save = () => {
        const opts = { preserveScroll: true, onSuccess: onDone };
        if (guardian) form.put(route('patients.guardians.update', [patientId, guardian.id]), opts);
        else form.post(route('patients.guardians.store', patientId), opts);
    };
    return (
        <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-3">
            <Field label="نام" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
            <Field label="موبایل" error={form.errors.mobile}><input className="input ltr" inputMode="tel" value={form.data.mobile} onChange={(e) => form.setData('mobile', toLatinDigits(e.target.value))} /></Field>
            <Field label="نسبت"><input className="input" placeholder="مادر، پدر، همسر…" value={form.data.relation} onChange={(e) => form.setData('relation', e.target.value)} /></Field>
            <div className="grid gap-2 sm:col-span-3 sm:grid-cols-2">
                {RIGHTS.map((r) => (
                    <Toggle key={r.key} checked={form.data[r.key as Right]} onChange={(v) => form.setData(r.key as Right, v)}
                        label={<span>{r.label}{'hint' in r && <span className="block text-[12px] text-faint">{r.hint}</span>}</span>} />
                ))}
            </div>
            <div className="flex justify-end gap-2 sm:col-span-3">
                <button type="button" className="btn-secondary" onClick={onDone}>انصراف</button>
                <button type="button" className="btn-primary" disabled={form.processing} onClick={save}>ذخیره</button>
            </div>
        </div>
    );
}
