/**
 * One of the clinic's own forms as the patient sees it (/pf/<token>, decisions/0331): no sign-in, the signed link is
 * the permission for this one copy. It shows the patient's first name, the clinic's name and the questions, never
 * anything from the record, and it is sent once.
 */
import { useForm, usePage } from '@inertiajs/react';
import { emptyAnswers, FormQuestions, type Answers } from '@/Components/forms/FormFields';
import GuestLayout from '@/Layouts/GuestLayout';
import { CheckCircle2, Loader2, Send } from '@/lib/icons';
import type { SharedProps } from '@/types';
import type { FormField } from '../../../../shared/forms';

interface Props { token: string; state: 'open' | 'filled' | 'expired'; clinic: string; first_name: string; title: string; intro: string | null; fields: FormField[] }

export default function PatientForm({ token, state, clinic, first_name, title, intro, fields }: Props) {
    const { errors } = usePage<SharedProps>().props;
    const form = useForm<Answers>(emptyAnswers(fields));
    if (state !== 'open') {
        return (
            <GuestLayout title={title}>
                <p className="text-[13px] text-muted">{clinic}</p>
                {state === 'filled' ? (
                    <p className="mt-3 flex items-center gap-2 text-[15px] text-ok"><CheckCircle2 size={20} />فرم شما رسید. سپاس، {first_name}.</p>
                ) : (
                    <p className="mt-3 text-[14px]">مهلت این فرم تمام شده است. برای لینک تازه با مطب تماس بگیرید.</p>
                )}
            </GuestLayout>
        );
    }
    return (
        <GuestLayout title={title}>
            <p className="text-[13px] text-muted">{clinic}</p>
            <h2 className="mt-1 text-lg font-bold">{title}</h2>
            <p className="mt-1 text-[13px] text-muted">{first_name} عزیز، {intro || 'لطفاً پرسش‌ها را پر کنید و بفرستید.'}</p>
            <form className="mt-4 grid gap-4" onSubmit={(e) => { e.preventDefault(); form.post(`/pf/${token}`, { preserveScroll: true }); }}>
                {errors.form && <p role="alert" className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{errors.form}</p>}
                <FormQuestions fields={fields} answers={form.data} onChange={(k, a) => form.setData(k, a)} errors={form.errors as Record<string, string | undefined>} />
                <button type="submit" className="btn-primary min-h-11" disabled={form.processing}>{form.processing ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}فرستادن فرم</button>
            </form>
        </GuestLayout>
    );
}
