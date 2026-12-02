/**
 * «بعداً» or «مورد ندارد» for one gap of the completion engine (decisions/0082): «بعداً» hides it until
 * a day, «مورد ندارد» for good with a reason. Used by «تکمیل پرونده» and its wizards.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { Field, Modal } from '@/Components/ui';
import { Clock, XCircle } from '@/lib/icons';

/** One gap as the server sends it (domain/completion/gaps.ts). */
export interface Gap {
    key: string;
    type: 'visit_unrecorded' | 'session_unsigned' | 'document_missing' | 'contract_unsigned' | 'installment_overdue' | 'patient_details' | 'letter_unanswered';
    patient: { id: number; name: string };
    day: string | null;
    detail: string;
    staff_id: number | null;
    ref: { visit_id?: number; session_id?: number; treatment_id?: number; letter_id?: number };
}

export default function GapMarkModal({ gap, onClose }: { gap: Gap; onClose: () => void }) {
    const [mode, setMode] = useState<'not_applicable' | 'later'>('later');
    const form = useForm({ key: gap.key, mark: mode, until: '', reason: '' });
    const pick = (m: typeof mode) => {
        setMode(m);
        form.setData('mark', m);
    };
    const submit = () => form.post(route('completion.mark'), { preserveScroll: true, onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title={`${gap.patient.name} · ${gap.detail}`}>
            <div className="grid gap-4">
                <div className="flex gap-2">
                    <button type="button" className={mode === 'later' ? 'btn-primary' : 'btn-secondary'} onClick={() => pick('later')}><Clock size={16} />بعداً</button>
                    <button type="button" className={mode === 'not_applicable' ? 'btn-primary' : 'btn-secondary'} onClick={() => pick('not_applicable')}><XCircle size={16} />مورد ندارد</button>
                </div>
                {mode === 'later'
                    ? <Field label="دوباره نشان داده شود از" error={form.errors.until}><JalaliDateInput value={form.data.until} onChange={(v) => form.setData('until', v ?? '')} maxYear={1410} /></Field>
                    : <Field label="دلیل" error={form.errors.reason}><input className="input" autoFocus value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || (mode === 'later' ? !form.data.until : !form.data.reason.trim())} onClick={submit}>ثبت</button>
                </div>
            </div>
        </Modal>
    );
}

