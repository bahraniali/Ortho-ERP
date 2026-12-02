/**
 * «پذیرش شد» for one appointment. A consultee who has not brought the documents the consultation
 * needs (policy `consultee.documents`, decisions/0136) is checked in only with a written reason when
 * the clinic blocks it; the server checks again and refuses a role that may not pass the rule.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Field, Modal } from '@/Components/ui';
import type { CalendarAppointment } from '@/lib/appointments';
import { AlertTriangle, CheckIn } from '@/lib/icons';

/** The check-in button for one appointment, asking for a reason when the clinic's rule requires one. */
export default function CheckInButton({ a, onDone }: { a: CalendarAppointment; onDone?: () => void }) {
    const [asking, setAsking] = useState(false);
    const [reason, setReason] = useState('');
    const [error, setError] = useState<string>();
    const post = (why: string | null) =>
        router.post(route('appointments.status', a.id), { status: 'checked_in', reason: why }, {
            preserveScroll: true,
            onSuccess: () => { setAsking(false); onDone?.(); },
            onError: (e) => { setError(Object.values(e)[0]); setAsking(true); },
        });
    const blocked = a.docs_block && a.missing_docs.length > 0;
    return (
        <>
            <button type="button" className="btn-secondary min-h-11" onClick={() => (blocked ? setAsking(true) : post(null))}><CheckIn size={16} />پذیرش شد</button>
            <Modal open={asking} onClose={() => setAsking(false)} title={`پذیرش ${a.patient.name}`}>
                <div className="grid gap-4">
                    <p className="flex items-start gap-2 rounded-xl border border-sun-ink/25 bg-sun px-4 py-3 text-[13px] text-sun-ink" role="note">
                        <AlertTriangle size={18} className="mt-0.5 shrink-0" />
                        {a.missing_docs.join(' و ')} نیامده است؛ پزشک بدون آن مشاوره نمی‌دهد. اگر بیمار آن را همراه دارد، اول در پرونده ثبت کنید.
                    </p>
                    <Field label="دلیل پذیرش بدون مدرک" error={error}>
                        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً عکس را همراه دارد، الان اسکن می‌شود" />
                    </Field>
                    <div className="flex justify-end gap-2 border-t border-line pt-4">
                        <button type="button" className="btn-secondary" onClick={() => setAsking(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={!reason.trim()} onClick={() => post(reason.trim())}><CheckIn size={16} />پذیرش با این دلیل</button>
                    </div>
                </div>
            </Modal>
        </>
    );
}

/** One line under the appointment: what the consultee still has to bring. */
export function MissingDocs({ a }: { a: CalendarAppointment }) {
    if (!a.missing_docs.length) return null;
    return <p className="flex items-center gap-1 text-[12px] text-warn"><AlertTriangle size={14} />{a.missing_docs.join('، ')} نیامده</p>;
}
