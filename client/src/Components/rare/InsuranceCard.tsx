/**
 * «بیمه» on the record's page (decisions/0117, 0225): the patient's policies, one per insurer (a teacher
 * with a supplementary policy has two), each with its number and expiry. «درمان جدید» picks which one
 * covers a treatment; with a policy, «ساخت سند» offers «صورت‌حساب بیمه». Insurers are added in
 * «تنظیمات ← بیمه‌ها».
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Card, ChoiceCards, Field } from '@/Components/ui';
import { ask } from '@/lib/confirm';
import { faDate } from '@/lib/format';
import { Pencil, Plus, Trash2 } from '@/lib/icons';

/** One policy, the number opened by the server. */
export interface Policy { insurer_id: number; insurer: string; policy_no: string | null; valid_until: string | null }

export interface Insurance {
    policies: Policy[];
    insurers: Array<{ id: number; name: string }>;
}

export default function InsuranceCard({ patientId, insurance, canEdit }: { patientId: number; insurance: Insurance; canEdit: boolean }) {
    const { policies, insurers } = insurance;
    const [editing, setEditing] = useState<Policy | 'new' | null>(null);
    if (!policies.length && !insurers.length) return null;
    const free = insurers.filter((i) => !policies.some((p) => p.insurer_id === i.id));
    const remove = async (p: Policy) => {
        if (await ask(`بیمهٔ ${p.insurer} از پرونده حذف شود؟ درمان‌هایی که با آن شروع شده‌اند همان سهم ثابت‌شده را نگه می‌دارند.`, { ok: 'حذف', danger: true }))
            router.put(route('patients.insurance', patientId), { insurer_id: p.insurer_id, remove: true }, { preserveScroll: true });
    };
    return (
        <Card title="بیمه" actions={canEdit && !editing && free.length > 0 && <button type="button" className="btn-ghost text-[13px]" onClick={() => setEditing('new')}><Plus size={16} />بیمه</button>}>
            {editing ? (
                <PolicyForm patientId={patientId} policy={editing === 'new' ? null : editing} insurers={editing === 'new' ? free : insurers} onClose={() => setEditing(null)} />
            ) : policies.length ? (
                <ul className="grid gap-1.5 text-[13px]">
                    {policies.map((p) => (
                        <li key={p.insurer_id} className="flex flex-wrap items-center gap-x-2">
                            <span className="font-medium">{p.insurer}</span>
                            <span className="text-muted">شمارهٔ {p.policy_no ?? '—'}{p.valid_until ? ` · اعتبار تا ${faDate(p.valid_until)}` : ''}</span>
                            {canEdit && (
                                <span className="ms-auto flex gap-1">
                                    <button type="button" className="btn-ghost min-h-8 px-2" aria-label={`ویرایش ${p.insurer}`} onClick={() => setEditing(p)}><Pencil size={14} /></button>
                                    <button type="button" className="btn-ghost min-h-8 px-2 text-bad" aria-label={`حذف ${p.insurer}`} onClick={() => remove(p)}><Trash2 size={14} /></button>
                                </span>
                            )}
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="text-[13px] text-muted">بیمه‌ای ثبت نشده است. با ثبت بیمه، «درمان جدید» پوشش آن را نشان می‌دهد و «صورت‌حساب بیمه» در «ساخت سند» می‌آید.</p>
            )}
        </Card>
    );
}

function PolicyForm({ patientId, policy, insurers, onClose }: { patientId: number; policy: Policy | null; insurers: Array<{ id: number; name: string }>; onClose: () => void }) {
    const form = useForm({ insurer_id: policy?.insurer_id ?? insurers[0]?.id ?? 0, policy_no: policy?.policy_no ?? '', valid_until: policy?.valid_until ?? '' });
    const save = () => form.put(route('patients.insurance', patientId), { preserveScroll: true, onSuccess: onClose });
    return (
        <div className="grid gap-3">
            {!policy && <Field label="بیمه" error={form.errors.insurer_id}><ChoiceCards size="sm" columns={2} value={form.data.insurer_id} onChange={(v) => form.setData('insurer_id', v ?? 0)} options={insurers.map((i) => ({ value: i.id, label: i.name }))} /></Field>}
            {policy && <p className="text-[13px] font-medium">{policy.insurer}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="شمارهٔ بیمه" error={form.errors.policy_no}><input className="input ltr" value={form.data.policy_no} onChange={(e) => form.setData('policy_no', e.target.value)} /></Field>
                <Field label="اعتبار تا" error={form.errors.valid_until}><JalaliDateInput value={form.data.valid_until} onChange={(v) => form.setData('valid_until', v)} /></Field>
            </div>
            <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                <button type="button" className="btn-primary" disabled={form.processing || !form.data.insurer_id} onClick={save}>ذخیره</button>
            </div>
        </div>
    );
}
