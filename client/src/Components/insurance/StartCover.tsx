/**
 * «پوشش بیمه» in «درمان جدید» (decisions/0224, owner's ask 2026-11-03): the patient's insurance for the
 * treatment about to start, as the server splits it (insurer, patient's share, the difference above the
 * tariff), and the choice between treating with insurance and giving the service without it. Above the
 * tariff, «با بیمه» means the patient signs «رضایت‌نامهٔ مابه‌التفاوت بیمه» before anything is owed; that
 * consent is written from the cover frozen at start. Nothing here decides money: the server does again.
 */
import { useEffect, useState } from 'react';
import { ChoiceCards } from '@/Components/ui';
import { getJson } from '@/lib/http';
import { money } from '@/lib/format';

/** The cover the server sends (domain/payments/patientCover.ts), the parts this card shows. */
export interface StartCoverData {
    insurer_id: number;
    insurer: string;
    price: number;
    split: { insurer: number; franchise: number; remainder: number; waived: number };
    tariff?: { tariff: number; over: number; over_tariff: 'consent' | 'without' | 'patient_choice' } | null;
}
/** `reason` (decisions/0304): why no insurer pays, or what limits the cover («خارج از سقف امسال», approval). */
interface Preview { options: Array<{ insurer_id: number; insurer: string; pays: number }>; cover: StartCoverData | null; reason: string | null; difference: number; choice_required: boolean }

export type InsuranceChoice = 'with' | 'without';

/** The patient's own part of a treatment: the insurer's cover taken off, unless it is given without insurance. */
export const patientPart = (total: number, cover: StartCoverData | null, choice: InsuranceChoice | null) => (cover && choice !== 'without' ? cover.split.franchise + cover.split.remainder : total);

/**
 * Inputs: the patient, the service, its level and price; the desk's choice (null: not said) and its error.
 * `onCover` hands the parent the cover, so the installments are the patient's part only.
 */
export default function StartCover({ patientId, serviceId, level, price, quantity = 1, value, onChange, insurerId, onInsurer, onCover, error }: {
    patientId: number; serviceId: number; level: string | null; price: number; value: InsuranceChoice | null; onChange: (v: InsuranceChoice | null) => void;
    /** Units of the price (decisions/0304): the insurer pays per tooth within its yearly limit. */
    quantity?: number;
    /** Which policy covers it when the patient has several (decisions/0225); null: the one that pays the most. */
    insurerId: number | null; onInsurer: (id: number | null) => void;
    onCover: (c: StartCoverData | null) => void; error?: string;
}) {
    const [preview, setPreview] = useState<Preview | null>(null);
    useEffect(() => {
        let live = true;
        const request = new AbortController();
        const q = new URLSearchParams({ service_id: String(serviceId), price: String(price), quantity: String(quantity), ...(level ? { level } : {}), ...(insurerId ? { insurer_id: String(insurerId) } : {}) });
        getJson<Preview>(`${route('treatments.cover_preview', patientId)}?${q}`, { signal: request.signal }).then(
            (p) => { if (live) { setPreview(p); onCover(p.cover); } },
            () => { if (live) { setPreview(null); onCover(null); } },
        );
        return () => { live = false; request.abort(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [patientId, serviceId, level, price, quantity, insurerId]);
    const c = preview?.cover;
    // No insurer pays: say why (no policy, not covered, the yearly limit), so a zero is never silent (decisions/0304).
    if (!c) return preview?.reason ? <p className="text-[13px] text-muted">بیمه: {preview.reason}</p> : null;
    const over = preview.difference;
    const own = c.split.franchise + c.split.remainder;
    return (
        <section className="grid gap-3 rounded-xl border border-line p-4">
            <h3 className="font-semibold">پوشش بیمه: {c.insurer}</h3>
            {preview.options.length > 1 && (
                <ChoiceCards size="sm" columns={2} value={insurerId ?? c.insurer_id} onChange={(v) => onInsurer(v as number)}
                    options={preview.options.map((o) => ({ value: o.insurer_id, label: o.insurer, hint: `پرداختی بیمه ${money(o.pays)}` }))} />
            )}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] sm:grid-cols-4">
                <div><dt className="text-muted">پرداختی بیمه</dt><dd className="font-semibold">{money(c.split.insurer)}</dd></div>
                <div><dt className="text-muted">سهم بیمار</dt><dd className="font-semibold">{money(c.split.franchise)}</dd></div>
                {over > 0 && <div><dt className="text-muted">مابه‌التفاوت</dt><dd className="font-semibold">{money(over)}</dd></div>}
                <div><dt className="text-muted">جمع پرداختی بیمار</dt><dd className="font-semibold">{money(own)}</dd></div>
            </dl>
            {preview.reason && <p className="text-[13px] text-warn">{preview.reason}</p>}
            {over > 0 && c.tariff && <p className="text-[13px] text-warn">هزینهٔ درمان {money(c.price)} است و تعرفهٔ بیمه {money(c.tariff.tariff)}؛ {money(over)} بالاتر از تعرفه است.</p>}
            <ChoiceCards size="sm" columns={2} allowEmpty={preview.choice_required} value={value ?? (preview.choice_required ? null : 'with')} onChange={(v) => onChange(v as InsuranceChoice | null)}
                options={[
                    { value: 'with', label: over > 0 ? 'انجام درمان با بیمه و رضایت‌نامه' : 'با بیمه', hint: over > 0 ? 'پیش از قرارداد، رضایت‌نامهٔ مابه‌التفاوت از «مدارک» امضا می‌شود؛ تا آن وقت چیزی بدهکار نمی‌شود.' : undefined },
                    { value: 'without', label: 'ارائهٔ خدمت بدون بیمه', hint: 'بیمار همهٔ هزینه را می‌پردازد و از بیمه چیزی خواسته نمی‌شود.' },
                ]} />
            {error && <p className="text-[13px] text-bad">{error}</p>}
        </section>
    );
}
