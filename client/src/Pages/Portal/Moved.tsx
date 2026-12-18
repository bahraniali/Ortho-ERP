/**
 * What /portal shows since the clinic's web portal closed (decisions/0391, owner's decision 2026-12-18): one short
 * page that sends the patient to the patient app at my.ortho.ir, and the outcome of a payment that came back
 * through the gateway, if any. No sign-in and no form here.
 */
import { Link, usePage } from '@inertiajs/react';
import GuestLayout from '@/Layouts/GuestLayout';
import { Smartphone } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Props {
    /** The patient app's home, e.g. https://my.ortho.ir/ (PATIENT_APP_URL). */
    app_url: string;
}

/** «صفحهٔ بیمار به اپ بیمار منتقل شد» with the button to the app. */
export default function PortalMoved({ app_url }: Props) {
    const { flash } = usePage<SharedProps>().props;
    return (
        <GuestLayout title="اپ بیمار ارتو">
            {flash.success && <p role="status" className="mb-4 rounded-xl bg-mint px-3 py-2 text-[13px] text-mint-ink">{flash.success}</p>}
            {flash.error && <p role="alert" className="mb-4 rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{flash.error}</p>}
            <h2 className="mb-1 font-semibold">صفحهٔ بیمار به اپ بیمار منتقل شد</h2>
            <p className="mb-5 text-[13px] text-muted">نوبت‌ها، پرداخت، مدارک و نوبت‌های فرزندتان از این پس در اپ بیمار ارتو است. با همان شماره موبایلی که در مطب ثبت کرده‌اید، یا با کدی که پذیرش مطب به شما می‌دهد، وارد شوید.</p>
            <a href={app_url} className="btn-primary min-h-12 w-full justify-center"><Smartphone size={18} />رفتن به اپ بیمار</a>
            <p className="mt-5 border-t border-line pt-4 text-center text-[13px] text-muted">همکاران مطب هستید؟ <Link href={route('login')} className="font-medium text-brand-700">ورود همکاران مطب</Link></p>
        </GuestLayout>
    );
}
