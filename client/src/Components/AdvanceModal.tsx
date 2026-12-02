/**
 * «پیش‌دریافت درمان» (decisions/0172): money taken after the consult for a treatment not yet started.
 * The desk reads the consent to the patient and confirms it; after saving, the receipt opens to print
 * and sign. The advance is taken off the treatment's first installment when its plan is built.
 */
import { useForm } from '@inertiajs/react';
import MoneyInput from '@/Components/MoneyInput';
import ReceiveFields, { newReceipt, type ReceiveData } from '@/Components/ReceiveFields';
import { ChoiceCards, Field, Modal, Toggle } from '@/Components/ui';
import { money, moneyUnitLabel } from '@/lib/format';

type Data = ReceiveData & { service_id: string; consent: boolean };

export default function AdvanceModal({ patientId, services, onClose }: { patientId: number; services: Array<{ id: number; name: string }>; onClose: () => void }) {
    const form = useForm<Data>({ ...newReceipt(0), service_id: '', consent: false });
    const errors = form.errors as Record<string, string | undefined>;
    const service = services.find((s) => String(s.id) === form.data.service_id)?.name;
    const submit = () => {
        form.transform((d) => ({ ...d, service_id: d.service_id ? Number(d.service_id) : null }));
        form.post(route('patients.advances.store', patientId), { onSuccess: onClose });
    };
    return (
        <Modal open onClose={onClose} title="پیش‌دریافت درمان">
            <div className="grid gap-4">
                <Field label="برای درمان" error={errors.service_id}>
                    <ChoiceCards size="sm" columns={2} value={form.data.service_id} onChange={(v) => form.setData('service_id', v)} options={[{ value: '', label: 'هنوز معلوم نیست' }, ...services.map((s) => ({ value: String(s.id), label: s.name }))]} />
                </Field>
                <Field label={`مبلغ (${moneyUnitLabel()})`} error={form.errors.amount}><MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} /></Field>
                <ReceiveFields data={form.data} setData={form.setData} errors={form.errors} />
                <Field label="یادداشت" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                <div className="rounded-xl border border-line bg-canvas p-3 text-[13px] leading-6">
                    <p>مبلغ {form.data.amount ? money(form.data.amount) : '…'} به‌عنوان پیش‌دریافت {service ? `درمان «${service}»` : 'درمان'} پرداخت شد. این مبلغ هنگام شروع درمان و ساخت اقساط از هزینهٔ درمان کم می‌شود.</p>
                    <div className="mt-2"><Toggle checked={form.data.consent} onChange={(v) => form.setData('consent', v)} label="این متن برای بیمار خوانده شد و پذیرفت" /></div>
                    {errors.consent && <p className="mt-1 text-bad">{errors.consent}</p>}
                </div>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.amount || !form.data.consent} onClick={submit}>ثبت و رسید</button>
                </div>
            </div>
        </Modal>
    );
}
