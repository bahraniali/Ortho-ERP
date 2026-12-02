/**
 * «نتیجه چه شد؟» after a call from the phone in hand (decisions/0300, owner's go 2026-11-09): CallButton opens it
 * when the person comes back to the app after a `tel:` link, so a call without Telefonchy also leaves its trace in
 * the record and closes (or moves to tomorrow) the person's call tasks. «بستن» records nothing.
 * After «درمان می‌خواهد» for an unknown number, the new enquiry («متقاضی») opens.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import CallResultForm, { type CallResultInput } from '@/Components/rare/CallResultForm';
import { bookingOfLead, firstError } from '@/Components/rare/CallSheet';
import { Modal } from '@/Components/ui';
import { toPersianDigits } from '@/lib/format';
import { postJson } from '@/lib/http';
import { Phone } from '@/lib/icons';

export default function ManualCallSheet({ number, patientId, leadId, onClose }: { number: string; patientId?: number; leadId?: number; onClose: () => void }) {
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const unknown = !patientId && !leadId;
    const save = (v: CallResultInput) => {
        setSaving(true);
        postJson<{ lead_id: number | null }>(route('phone_calls.manual'), { number, patient_id: patientId ?? null, lead_id: leadId ?? null, ...v })
            .then((r) => {
                onClose();
                if (unknown && r.lead_id) router.visit(route('leads.show', r.lead_id));
                else if (v.result === 'booked' && leadId) router.visit(bookingOfLead(leadId));
                else router.reload();
            })
            .catch((e) => setError(firstError(e, 'ثبت نشد؛ دوباره امتحان کنید.')))
            .finally(() => setSaving(false));
    };
    return (
        <Modal open onClose={onClose} title={<span className="flex items-center gap-2"><Phone size={18} />نتیجه چه شد؟ <span className="ltr text-muted">{toPersianDigits(number)}</span></span>}>
            <CallResultForm unknown={unknown} saving={saving} error={error} onSave={save} />
        </Modal>
    );
}
