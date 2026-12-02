/**
 * «مشاورهٔ تازه» from a patient's record (decisions/0234, owner's ask 2026-11-03): someone the clinic already
 * knows asks about another treatment, e.g. orthodontics done and now cosmetic work. It opens a consultation
 * on the CRM board linked to the record, with how they asked and what about; the server then opens its page.
 * Loaded lazily, because few visits to a record open a consultation.
 */
import { useForm } from '@inertiajs/react';
import { ChoiceCards, Field, Modal } from '@/Components/ui';

/** How a known patient usually asks: the sources reception picks from on this form. */
const SOURCES = { phone: 'تماس تلفنی', walk_in: 'مراجعهٔ حضوری', instagram: 'اینستاگرام', website: 'سایت', other: 'سایر' };

export default function NewConsultationModal({ patientId, treatments, onClose }: { patientId: number; treatments: Array<{ id: number; name: string }>; onClose: () => void }) {
    const form = useForm({ source: 'walk_in', service_ids: [] as number[], note: '' });
    const serviceError = Object.entries(form.errors).find(([k]) => k.startsWith('service_ids'))?.[1];
    return (
        <Modal open onClose={onClose} title="مشاورهٔ تازه" wide>
            <div className="grid gap-4">
                {(form.errors as Record<string, string>).patient && <p className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{(form.errors as Record<string, string>).patient}</p>}
                <Field label="دربارهٔ چه درمانی می‌پرسد" error={serviceError}>
                    <ChoiceCards<number> size="sm" columns={3} multiple value={form.data.service_ids} onChange={(v) => form.setData('service_ids', v)} options={treatments.map((t) => ({ value: t.id, label: t.name }))} />
                </Field>
                <Field label="از کجا" error={form.errors.source}>
                    <ChoiceCards size="sm" columns={3} value={form.data.source} onChange={(v) => form.setData('source', v)} options={Object.entries(SOURCES).map(([value, label]) => ({ value, label }))} />
                </Field>
                <Field label="یادداشت (اختیاری)" error={form.errors.note}><textarea className="input min-h-16" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                <p className="text-[13px] text-muted">مشاوره در بورد «متقاضیان» با برچسب «بیمار قبلی» پیگیری می‌شود و با شروع همین درمان بسته می‌شود.</p>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>بازگشت</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('patients.consultation', patientId))}>باز کردن مشاوره</button>
                </div>
            </div>
        </Modal>
    );
}
