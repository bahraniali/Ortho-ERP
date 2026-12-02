/**
 * A friend's form from a patient's referral link (/i/<token>, decisions/0112): name and mobile, which
 * become a lead in the clinic's «متقاضیان». No sign-in; only the patient's first name is shown.
 */
import { useForm, usePage } from '@inertiajs/react';
import { Field } from '@/Components/ui';
import GuestLayout from '@/Layouts/GuestLayout';
import { toLatinDigits } from '@/lib/format';
import { CheckCircle2, Send } from '@/lib/icons';
import type { SharedProps } from '@/types';

export default function Referral({ token, clinic, first_name }: { token: string; clinic: string; first_name: string }) {
    const { flash } = usePage<SharedProps>().props;
    const form = useForm({ name: '', mobile: '', interest: '' });
    return (
        <GuestLayout title="معرفی به مطب">
            <p className="text-[13px] text-muted">{clinic}</p>
            <h2 className="mt-1 text-lg font-bold">{first_name} شما را به {clinic} معرفی کرده است</h2>
            {flash.success ? (
                <p className="mt-4 flex items-center gap-2 text-[15px] text-ok"><CheckCircle2 size={20} />{flash.success}</p>
            ) : (
                <form className="mt-4 grid gap-3" onSubmit={(e) => { e.preventDefault(); form.post(`/i/${token}`, { preserveScroll: true }); }}>
                    <Field label="نام و نام خانوادگی" error={form.errors.name}><input className="input" value={form.data.name} onChange={(e) => form.setData('name', e.target.value)} /></Field>
                    <Field label="موبایل" error={form.errors.mobile}><input className="input ltr" inputMode="tel" value={form.data.mobile} onChange={(e) => form.setData('mobile', toLatinDigits(e.target.value))} /></Field>
                    <Field label="دربارهٔ چه درمانی می‌پرسید؟ (اختیاری)" error={form.errors.interest}><input className="input" value={form.data.interest} onChange={(e) => form.setData('interest', e.target.value)} /></Field>
                    <p className="text-[12px] text-muted">مطب فقط برای همین درخواست با شما تماس می‌گیرد.</p>
                    <button type="submit" className="btn-primary min-h-11" disabled={form.processing}><Send size={18} />ثبت</button>
                </form>
            )}
        </GuestLayout>
    );
}
