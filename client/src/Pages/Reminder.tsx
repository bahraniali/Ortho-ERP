/**
 * What a patient sees after tapping the link in a reminder (decisions/0008): the one visit, and
 * «می‌آیم» or «لغو نوبت» while still allowed. No sign-in; the signed link is the permission.
 */
import { useForm, usePage } from '@inertiajs/react';
import { StatusDot } from '@/Components/ui';
import GuestLayout from '@/Layouts/GuestLayout';
import { ask } from '@/lib/confirm';
import { toPersianDigits } from '@/lib/format';
import { CheckCircle2, Phone, XCircle } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Props {
    token: string;
    clinic: { name: string; phone: string | null };
    visit: { first_name: string; type: string; when: string; status: string; status_label: string };
    upcoming: boolean;
    confirmed_by_patient: boolean;
    can_cancel: boolean;
    cancel_hours: number | null;
}

export default function Reminder({ token, clinic, visit, upcoming, confirmed_by_patient, can_cancel, cancel_hours }: Props) {
    const form = useForm({});
    const { flash, errors } = usePage<SharedProps>().props;
    const post = (action: 'confirm' | 'cancel') => form.post(`/r/${token}/${action}`, { preserveScroll: true });
    return (
        <GuestLayout title="نوبت شما">
            <p className="text-[13px] text-muted">{clinic.name}</p>
            <h2 className="mt-1 text-lg font-bold">نوبت {visit.first_name}</h2>
            <dl className="mt-4 grid gap-3 text-[14px]">
                <div><dt className="text-faint">زمان</dt><dd className="font-medium">{visit.when}</dd></div>
                <div><dt className="text-faint">نوع</dt><dd className="font-medium">{visit.type}</dd></div>
                <div><dt className="text-faint">وضعیت</dt><dd><StatusDot tone={upcoming ? 'ok' : 'idle'}>{visit.status_label}</StatusDot></dd></div>
            </dl>
            {flash.success && <p role="status" className="mt-4 rounded-xl bg-mint px-3 py-2 text-[13px] text-mint-ink">{flash.success}</p>}
            {Object.values(errors)[0] && <p role="alert" className="mt-4 rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{Object.values(errors)[0]}</p>}
            {upcoming && (
                <div className="mt-5 grid gap-2">
                    {confirmed_by_patient ? (
                        <p className="flex items-center gap-2 text-[14px] text-ok"><CheckCircle2 size={18} />به مطب خبر داده‌اید که می‌آیید.</p>
                    ) : (
                        <button type="button" className="btn-primary min-h-11" disabled={form.processing} onClick={() => post('confirm')}><CheckCircle2 size={18} />می‌آیم</button>
                    )}
                    {can_cancel ? (
                        <button type="button" className="btn-secondary min-h-11 text-bad" disabled={form.processing} onClick={async () => { if (await ask('این نوبت لغو شود؟', { danger: true })) post('cancel'); }}><XCircle size={18} />لغو نوبت</button>
                    ) : (
                        <p className="text-[13px] text-muted">
                            {cancel_hours === null ? 'برای لغو یا جابه‌جایی با مطب تماس بگیرید.' : `لغو آنلاین تا ${toPersianDigits(String(cancel_hours))} ساعت مانده به نوبت ممکن است؛ اکنون با مطب تماس بگیرید.`}
                        </p>
                    )}
                </div>
            )}
            {clinic.phone && (
                <a className="btn-ghost mt-3 min-h-11 w-full" href={`tel:${clinic.phone}`}><Phone size={18} /><span className="ltr">{toPersianDigits(clinic.phone)}</span></a>
            )}
        </GuestLayout>
    );
}
