/**
 * What a waitlisted patient sees after tapping the link in an offer (decisions/0009): the one
 * freed time, and «قبول» or «نمی‌خواهم» while the offer stands. No sign-in; the signed link is
 * the permission for that one offer.
 */
import { useForm, usePage } from '@inertiajs/react';
import { StatusDot } from '@/Components/ui';
import GuestLayout from '@/Layouts/GuestLayout';
import { toPersianDigits } from '@/lib/format';
import { CheckCircle2, Phone, XCircle } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Props {
    token: string;
    clinic: { name: string; phone: string | null };
    offer: { first_name: string; type: string; when: string; until: string; status: string; status_label: string; replaces: boolean };
    can_answer: boolean;
}

export default function WaitlistOffer({ token, clinic, offer, can_answer }: Props) {
    const form = useForm({});
    const { flash, errors } = usePage<SharedProps>().props;
    const post = (action: 'accept' | 'decline') => form.post(`/w/${token}/${action}`, { preserveScroll: true });
    return (
        <GuestLayout title="نوبت خالی">
            <p className="text-[13px] text-muted">{clinic.name}</p>
            <h2 className="mt-1 text-lg font-bold">نوبت خالی برای {offer.first_name}</h2>
            <dl className="mt-4 grid gap-3 text-[14px]">
                <div><dt className="text-faint">زمان</dt><dd className="font-medium">{offer.when}</dd></div>
                <div><dt className="text-faint">نوع</dt><dd className="font-medium">{offer.type}</dd></div>
                <div><dt className="text-faint">وضعیت</dt><dd><StatusDot tone={can_answer ? 'ok' : 'idle'}>{offer.status_label}</StatusDot></dd></div>
                {can_answer && <div><dt className="text-faint">مهلت پاسخ</dt><dd className="font-medium">{offer.until}</dd></div>}
            </dl>
            {offer.replaces && can_answer && <p className="mt-3 text-[13px] text-muted">با قبول، نوبت فعلی شما به این زمان منتقل می‌شود.</p>}
            {flash.success && <p role="status" className="mt-4 rounded-xl bg-mint px-3 py-2 text-[13px] text-mint-ink">{flash.success}</p>}
            {Object.values(errors)[0] && <p role="alert" className="mt-4 rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{Object.values(errors)[0]}</p>}
            {can_answer && (
                <div className="mt-5 grid gap-2">
                    <button type="button" className="btn-primary min-h-11" disabled={form.processing} onClick={() => post('accept')}><CheckCircle2 size={18} />قبول، این نوبت را می‌خواهم</button>
                    <button type="button" className="btn-secondary min-h-11" disabled={form.processing} onClick={() => post('decline')}><XCircle size={18} />نمی‌خواهم</button>
                    <p className="text-[12px] text-faint">اگر قبول نکنید، در فهرست انتظار می‌مانید.</p>
                </div>
            )}
            {clinic.phone && (
                <a className="btn-ghost mt-3 min-h-11 w-full" href={`tel:${clinic.phone}`}><Phone size={18} /><span className="ltr">{toPersianDigits(clinic.phone)}</span></a>
            )}
        </GuestLayout>
    );
}
