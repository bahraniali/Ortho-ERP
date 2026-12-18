/**
 * «شماره عوض شد» on the patient page (owner's decision 2026-12-18, D5; decisions/0392): staff enter the new number,
 * the patient reads back the code the clinic texted to it, and the record, the patient app and the old number's
 * links follow. Where this server sends no SMS, staff confirm instead that the patient is at the desk.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import { Field, Modal } from '@/Components/ui';
import { toLatinDigits, toPersianDigits } from '@/lib/format';
import { Loader2, Phone } from '@/lib/icons';

/** The button and its dialog. `byCode`: the new number is proven by an SMS code (else in person). */
export default function MobileChange({ patientId, byCode }: { patientId: number; byCode: boolean }) {
    const [open, setOpen] = useState(false);
    const [codeSent, setCodeSent] = useState(false);
    const form = useForm({ mobile: '', code: '', in_person: false });
    const close = () => {
        setOpen(false);
        setCodeSent(false);
        form.reset();
        form.clearErrors();
    };
    const sendCode = () => form.post(route('patients.mobile.code', patientId), { preserveScroll: true, onSuccess: () => setCodeSent(true) });
    const change = () => form.post(route('patients.mobile.change', patientId), { preserveScroll: true, onSuccess: close });
    const digits = (v: string) => toLatinDigits(v).replace(/\D/g, '');
    return (
        <>
            <button type="button" className="btn-ghost min-h-9 px-2 text-[12px]" onClick={() => setOpen(true)}><Phone size={14} />شماره عوض شد</button>
            <Modal open={open} onClose={close} title="شمارهٔ موبایل بیمار عوض شد">
                <div className="grid gap-3">
                    <p className="text-[13px] text-muted">شمارهٔ تازه جای شمارهٔ فعلی می‌نشیند. اپ بیمار به شمارهٔ تازه می‌رود و از دستگاه‌های قبلی خارج می‌شود و لینک‌های پرداختی که به شمارهٔ قبلی رفته لغو می‌شوند.</p>
                    <Field label="شمارهٔ موبایل تازه" error={form.errors.mobile}>
                        <input className="input ltr" inputMode="tel" autoFocus disabled={codeSent} value={toPersianDigits(form.data.mobile)} onChange={(e) => form.setData('mobile', digits(e.target.value))} />
                    </Field>
                    {byCode && codeSent && (
                        <Field label="کدی که به شمارهٔ تازه پیامک شد" error={form.errors.code} hint="کد را از بیمار بپرسید؛ دو دقیقه اعتبار دارد.">
                            <input className="input ltr text-center tracking-[0.4em]" inputMode="numeric" autoComplete="off" maxLength={5} value={toPersianDigits(form.data.code)} onChange={(e) => form.setData('code', digits(e.target.value))} />
                        </Field>
                    )}
                    {!byCode && (
                        <Field error={(form.errors as Record<string, string>).in_person}>
                            <label className="flex items-start gap-2 text-[13px]">
                                <input type="checkbox" className="mt-1" checked={form.data.in_person} onChange={(e) => form.setData('in_person', e.target.checked)} />
                                پیامک در این مطب فعال نیست. بیمار (یا ولی او) با مدرک شناسایی در مطب حاضر است و شمارهٔ تازه را خودش داده است.
                            </label>
                        </Field>
                    )}
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={close}>انصراف</button>
                        {byCode && !codeSent ? (
                            <button type="button" className="btn-primary" disabled={form.processing || !form.data.mobile} onClick={sendCode}>{form.processing && <Loader2 size={16} className="animate-spin" />}ارسال کد به شمارهٔ تازه</button>
                        ) : (
                            <button type="button" className="btn-primary" disabled={form.processing || !form.data.mobile || (byCode ? !form.data.code : !form.data.in_person)} onClick={change}>{form.processing && <Loader2 size={16} className="animate-spin" />}ثبت شمارهٔ تازه</button>
                        )}
                    </div>
                </div>
            </Modal>
        </>
    );
}
