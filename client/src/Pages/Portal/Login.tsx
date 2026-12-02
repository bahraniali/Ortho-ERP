/** Patients and guardians sign in with the mobile number the clinic has on file. */
import { Link, usePage } from '@inertiajs/react';
import GuestLayout from '@/Layouts/GuestLayout';
import { OtpForm } from '@/Pages/Auth/Login';
import type { SharedProps } from '@/types';

/** The portal's sign-in page. */
export default function PortalLogin() {
    const { sms } = usePage<SharedProps>().props;
    return (
        <GuestLayout title="صفحهٔ بیمار">
            <h2 className="mb-1 font-semibold">صفحهٔ بیمار</h2>
            <p className="mb-4 text-[13px] text-muted">با شماره موبایلی که در مطب ثبت کرده‌اید وارد شوید؛ نوبت‌ها، پرداخت و مدارک خود یا فرزندتان را اینجا می‌بینید.</p>
            {sms ? <OtpForm codeRoute="portal.login.code" verifyRoute="portal.login.verify" /> : <p className="rounded-xl bg-canvas px-3 py-3 text-[13px] text-muted" role="status">ورود بیماران با کد پیامکی است و پیامک این مطب هنوز راه‌اندازی نشده است. برای نوبت با پذیرش مطب تماس بگیرید.</p>}
            <p className="mt-5 border-t border-line pt-4 text-center text-[13px] text-muted">همکاران مطب هستید؟ <Link href={route('login')} className="font-medium text-brand-700">ورود همکاران مطب</Link></p>
        </GuestLayout>
    );
}
