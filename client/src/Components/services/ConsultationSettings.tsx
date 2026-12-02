/**
 * «مشاوره» on a treatment's page (decisions/0308, owner's decision 2026-11-10): the visit its consultation is booked
 * with, the consultation's fee and the documents needed before booking (an OPG for an implant, none for bleaching).
 * Saved at once, like doctors and insurance; «پیش‌فرض مطب» drops the treatment's own settings. A lead asking about
 * this treatment gets these when its consultation is booked.
 */
import { router } from '@inertiajs/react';
import { useState } from 'react';
import MoneyInput from '@/Components/MoneyInput';
import { ChoiceCards, Field } from '@/Components/ui';
import { money, moneyUnitLabel } from '@/lib/format';
import { Save } from '@/lib/icons';

export interface Consultation { appointment_type_id: number | null; fee: number | null; documents: string[] }
interface VisitType { id: number; code: string; name: string; duration_min: number; fee: number; is_active: number | boolean }

export default function ConsultationSettings({ serviceId, consultation, types, kinds }: {
    serviceId: number;
    consultation: Consultation | null;
    types: VisitType[];
    /** The document kinds a treatment may ask for, code → label. */
    kinds: Record<string, string>;
}) {
    const initial: Consultation = consultation ?? { appointment_type_id: null, fee: null, documents: [] };
    const [value, setValue] = useState<Consultation>(initial);
    const [own, setOwn] = useState(consultation !== null);
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [saving, setSaving] = useState(false);
    const active = types.filter((t) => t.is_active);
    const consult = active.find((t) => t.code === 'consult');
    const type = active.find((t) => t.id === value.appointment_type_id) ?? consult;
    const save = (body: object) => router.put(route('services.consultation', serviceId), body as never, {
        preserveScroll: true,
        onStart: () => { setSaving(true); setErrors({}); },
        onFinish: () => setSaving(false),
        onError: (e) => setErrors(e as Record<string, string>),
    });
    return (
        <div className="grid gap-3 text-[13px]">
            <ChoiceCards size="sm" columns={2} value={own ? 'own' : 'clinic'} onChange={(v) => { setOwn(v === 'own'); if (v === 'clinic' && consultation) save({ reset: true }); }}
                options={[{ value: 'clinic', label: 'پیش‌فرض مطب' }, { value: 'own', label: 'مشاورهٔ ویژهٔ این درمان' }]} />
            {!own ? (
                <p className="text-muted">نوبت «{consult?.name ?? 'مشاوره'}»، هزینهٔ همان نوع نوبت و مدارک «قوانین مطب ← مدارک لازم مشاورهٔ اول».</p>
            ) : (<>
                <Field label="نوع نوبت مشاوره" error={errors.appointment_type_id} hint="مدت و پزشکان از همین نوع نوبت می‌آید؛ برای مدت دیگر یک نوع نوبت تازه بسازید.">
                    <select className="input" value={value.appointment_type_id ?? ''} onChange={(e) => setValue({ ...value, appointment_type_id: e.target.value ? Number(e.target.value) : null })}>
                        <option value="">{consult?.name ?? 'مشاوره'} (پیش‌فرض)</option>
                        {active.filter((t) => t.id !== consult?.id).map((t) => <option key={t.id} value={t.id}>{t.name} ({t.duration_min} دقیقه)</option>)}
                    </select>
                </Field>
                <Field label={`هزینهٔ مشاوره (${moneyUnitLabel()})`} error={errors.fee} hint={`خالی: هزینهٔ نوع نوبت (${money(type?.fee ?? 0)}). پس از انجام ویزیت در حساب بیمار ثبت می‌شود.`}>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="w-48"><MoneyInput value={value.fee ?? 0} onChange={(v) => setValue({ ...value, fee: v })} /></div>
                        {value.fee !== null && <button type="button" className="btn-ghost" onClick={() => setValue({ ...value, fee: null })}>هزینهٔ نوع نوبت</button>}
                    </div>
                </Field>
                <Field label="مدارک لازم پیش از نوبت مشاوره" error={errors.documents} hint="هیچ‌کدام: این مشاوره مدرکی لازم ندارد.">
                    <ChoiceCards size="sm" multiple columns={3} value={value.documents} onChange={(v) => setValue({ ...value, documents: v })} options={Object.entries(kinds).map(([k, label]) => ({ value: k, label }))} />
                </Field>
                <div className="flex justify-end"><button type="button" className="btn-primary" disabled={saving} onClick={() => save(value)}><Save size={16} />ذخیره</button></div>
            </>)}
        </div>
    );
}
