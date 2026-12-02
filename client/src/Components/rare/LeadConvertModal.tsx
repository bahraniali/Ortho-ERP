/**
 * «تشکیل پروندهٔ سبک» for a lead (decisions/0137): link a patient of this clinic with the same mobile,
 * or make a new light record. The lead stays open and is followed up until its treatment starts. Loaded
 * lazily by the lead page, because a lead gets its record once.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import { Modal } from '@/Components/ui';

/** A patient of this clinic with the lead's mobile. */
export type Match = { id: number; name: string; mobile: string | null };

export default function LeadConvertModal({ leadId, name, mobile, matches, onClose }: { leadId: number; name: string; mobile: string | null; matches: Match[]; onClose: () => void }) {
    // One request key while the dialog is open: a second click returns the record the first one made (decisions/0261).
    const [requestKey] = useState(() => crypto.randomUUID());
    const convert = (patientId: number | null) => router.post(route('leads.convert', leadId), { ...(patientId ? { patient_id: patientId } : {}), request_key: requestKey });
    return (
        <Modal open onClose={onClose} title="تشکیل پروندهٔ سبک">
            <div className="grid gap-3">
                {matches.length > 0 && (
                    <>
                        <p className="text-[14px] text-muted">بیمارانی با همین موبایل در مطب هستند. اگر همین شخص است، به پرونده‌اش وصل کنید:</p>
                        {matches.map((p) => (
                            <button key={p.id} type="button" className="btn-secondary justify-between" onClick={() => convert(p.id)}>{p.name}<span dir="ltr" className="text-muted">{p.mobile}</span></button>
                        ))}
                        <p className="pt-2 text-[14px] text-muted">یا:</p>
                    </>
                )}
                <p className="text-[14px]">پرونده‌ای تازه با نام «{name}»{mobile ? ` و موبایل ${mobile}` : ''} ساخته می‌شود. این پروندهٔ سبکِ مراجعه‌کننده است: متقاضی باز می‌ماند و پیگیری ادامه دارد؛ وقتی درمانی برایش شروع شود، وضعیت متقاضی «شروع درمان» می‌شود.</p>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" onClick={() => convert(null)}>ساخت پروندهٔ تازه</button>
                </div>
            </div>
        </Modal>
    );
}
