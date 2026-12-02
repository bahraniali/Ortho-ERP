/**
 * The call sheet for a click-to-call through Telefonchy: it starts the call, follows its state until it connects
 * or fails, and links an enquiry to its booking form.
 */
import { router } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';
import CallResultForm, { type CallResultInput } from '@/Components/rare/CallResultForm';
import { Modal } from '@/Components/ui';
import { toPersianDigits } from '@/lib/format';
import { getJson, JsonError, postJson } from '@/lib/http';
import { Phone } from '@/lib/icons';

const STATES: Record<string, string> = { queued: 'در صف تلفنچی…', routing: 'داخلی شما زنگ می‌خورد…', dialing: 'در حال گرفتن شماره…', answered: 'وصل شد', failed: 'وصل نشد' };
/** Ask Telefonchy every 2.5 seconds, for at most a minute (its guide's advice). */
const POLL_MS = 2500;
const POLL_LIMIT = 24;

/** The first message of a refused request, or the fallback. */
export const firstError = (e: unknown, fallback: string): string => (e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : fallback);

/**
 * Where a call's «نوبت گرفت» goes for an enquiry: its page with the booking form open. The result only goes into the
 * log; the lead is «نوبت گرفت» once the visit is on the calendar (owner 2026-11-10, decisions/0303).
 */
export const bookingOfLead = (leadId: number): string => `${route('leads.show', leadId)}?book=1`;

/**
 * One call through Telefonchy (decisions/0139): place it, show where it stands, then «نتیجه چه شد؟»
 * (decisions/0300), which goes into the lead's log and closes or moves the person's call tasks.
 * Loaded only when someone presses «تماس».
 */
export default function CallSheet({ number, patientId, leadId, onClose }: { number: string; patientId?: number; leadId?: number; onClose: () => void }) {
    const [call, setCall] = useState<{ id: number } | null>(null);
    const [status, setStatus] = useState('queued');
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const started = useRef(false);
    useEffect(() => {
        if (started.current) return;
        started.current = true;
        postJson<{ id: number }>(route('phone_calls.store'), { number, patient_id: patientId ?? null, lead_id: leadId ?? null })
            .then(setCall)
            .catch((e) => setError(firstError(e, 'تماس برقرار نشد.')));
    }, []);
    useEffect(() => {
        if (!call) return;
        let n = 0;
        const t = setInterval(() => {
            if (++n > POLL_LIMIT) return clearInterval(t);
            getJson<{ status: string }>(route('phone_calls.show', call.id)).then((r) => {
                setStatus(r.status);
                if (r.status === 'answered' || r.status === 'failed') clearInterval(t);
            }).catch(() => clearInterval(t));
        }, POLL_MS);
        return () => clearInterval(t);
    }, [call]);
    const save = (v: CallResultInput) => {
        if (!call) return;
        setSaving(true);
        postJson(route('phone_calls.result', call.id), v)
            .then(() => {
                onClose();
                if (v.result === 'booked' && leadId) router.visit(bookingOfLead(leadId));
                else router.reload();
            })
            .catch((e) => setError(firstError(e, 'ثبت نشد؛ دوباره امتحان کنید.')))
            .finally(() => setSaving(false));
    };
    return (
        <Modal open onClose={onClose} title={<span className="flex items-center gap-2"><Phone size={18} /><span className="ltr">{toPersianDigits(number)}</span></span>}>
            <div className="grid gap-4">
                {!call && error ? <p className="text-[13px] text-bad" role="alert">{error}</p> : <p className="text-[14px]" role="status">{call ? STATES[status] ?? status : 'در حال وصل شدن به تلفنچی…'}</p>}
                {call && <CallResultForm saving={saving} error={error} onSave={save} />}
            </div>
        </Modal>
    );
}
