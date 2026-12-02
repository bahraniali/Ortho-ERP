import { Link, useForm, usePage } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import { Field, PasswordInput } from '@/Components/ui';
import GuestLayout from '@/Layouts/GuestLayout';
import { toLatinDigits, toPersianDigits } from '@/lib/format';
import { Loader2, Lock, Message } from '@/lib/icons';
import type { SharedProps } from '@/types';

/**
 * Staff sign-in: mobile and password, or a code by SMS when one can be sent. The server checks
 * them against Ortho Core when sign-in goes through Core (decisions/0031); there is no
 * «ورود با حساب ارتو» button (owner's decision 2026-10-25). A doctor with an invite code from
 * the Ortho team starts a new clinic from «ساخت مطب».
 */
/** `newClinic`: «ساخت مطب» is offered, only on a multi-clinic server with sign-in through Core (decisions/0372). */
export default function Login({ newClinic = false }: { newClinic?: boolean }) {
    const { sms, flash } = usePage<SharedProps>().props;
    const [mode, setMode] = useState<'password' | 'code'>(flash.otp_sent ? 'code' : 'password');
    return (
        <GuestLayout title="ورود">
            {flash.error && <p className="mb-4 rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink" role="alert">{flash.error}</p>}
            {sms && (
                <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-canvas p-1" role="tablist" aria-label="روش ورود">
                    {([['password', 'رمز عبور', Lock], ['code', 'کد پیامکی', Message]] as const).map(([key, label, Icon]) => (
                        <button key={key} type="button" role="tab" aria-selected={mode === key} onClick={() => setMode(key)}
                            className={`flex min-h-10 items-center justify-center gap-2 rounded-xl text-[14px] ${mode === key ? 'bg-surface font-semibold text-brand-700 shadow-card' : 'text-muted'}`}>
                            <Icon size={16} />{label}
                        </button>
                    ))}
                </div>
            )}
            {mode === 'password' || !sms ? <PasswordForm /> : <OtpForm codeRoute="login.code" verifyRoute="login.verify" />}
            {newClinic && <p className="mt-5 text-center text-[13px] text-muted">کد دعوت ساخت مطب از تیم ارتو دارید؟ <Link href={route('clinic.new')} className="font-medium text-brand-700">ساخت مطب</Link></p>}
            <p className="mt-5 border-t border-line pt-4 text-center text-[13px] text-muted">بیمار یا ولی بیمار هستید؟ <Link href={route('portal.login')} className="font-medium text-brand-700">ورود به صفحهٔ بیمار</Link></p>
            <p className="mt-3 flex justify-center gap-4 text-[12px] text-faint"><Link href={route('terms')}>شرایط استفاده</Link><Link href={route('privacy')}>حریم خصوصی</Link></p>
        </GuestLayout>
    );
}

function PasswordForm() {
    const { flash } = usePage<SharedProps>().props;
    const form = useForm({ mobile: '', password: '' });
    return (
        <form onSubmit={(e) => { e.preventDefault(); form.post(route('login.password'), { onError: () => form.reset('password') }); }} className="grid gap-4">
            {flash.success && <p className="rounded-xl bg-mint px-3 py-2 text-[13px] text-mint-ink" role="status">{flash.success}</p>}
            <Field label="شماره موبایل" error={form.errors.mobile}>
                <input className="input ltr text-left" inputMode="tel" autoComplete="username" autoFocus placeholder="09xxxxxxxxx" value={toPersianDigits(form.data.mobile)} onChange={(e) => form.setData('mobile', toLatinDigits(e.target.value))} />
            </Field>
            <Field label="رمز عبور" error={form.errors.password}>
                <PasswordInput autoComplete="current-password" value={form.data.password} onChange={(v) => form.setData('password', v)} />
            </Field>
            <button className="btn-primary min-h-11" disabled={form.processing || !form.data.mobile || !form.data.password}>{form.processing && <Loader2 size={16} className="animate-spin" />}ورود</button>
        </form>
    );
}

/** Sign-in with a one-time code by SMS: mobile first, then the five-digit code. */
export function OtpForm({ codeRoute, verifyRoute }: { codeRoute: string; verifyRoute: string }) {
    const { flash } = usePage<SharedProps>().props;
    const sent = flash.otp_sent;
    const form = useForm({ mobile: sent?.mobile ?? '', code: '' });
    const [step, setStep] = useState<'mobile' | 'code'>(sent ? 'code' : 'mobile');
    const [left, setLeft] = useState(0);

    useEffect(() => {
        if (!sent) return;
        setStep('code');
        form.setData('mobile', sent.mobile);
        setLeft(60);
    }, [sent?.mobile, sent?.ttl]);
    useEffect(() => {
        if (left <= 0) return;
        const t = setTimeout(() => setLeft(left - 1), 1000);
        return () => clearTimeout(t);
    }, [left]);

    const sendCode = () => form.post(route(codeRoute), { preserveScroll: true });
    const verify = () => form.post(route(verifyRoute));

    return (
        <>
            {flash.success && <p className="mb-4 rounded-xl bg-mint px-3 py-2 text-[13px] text-mint-ink" role="status">{flash.success}</p>}
            {step === 'mobile' ? (
                <form onSubmit={(e) => { e.preventDefault(); sendCode(); }} className="grid gap-4">
                    <Field label="شماره موبایل" error={form.errors.mobile}>
                        <input className="input ltr text-left" inputMode="tel" autoComplete="tel" autoFocus placeholder="09xxxxxxxxx" value={toPersianDigits(form.data.mobile)} onChange={(e) => form.setData('mobile', toLatinDigits(e.target.value))} />
                    </Field>
                    <button className="btn-primary min-h-11" disabled={form.processing}>{form.processing && <Loader2 size={16} className="animate-spin" />}دریافت کد ورود</button>
                </form>
            ) : (
                <form onSubmit={(e) => { e.preventDefault(); verify(); }} className="grid gap-4">
                    <p className="text-[13px] text-muted">کد ورود به <span className="ltr font-medium text-ink">{toPersianDigits(form.data.mobile)}</span> پیامک شد.</p>
                    <Field label="کد ورود" error={form.errors.code}>
                        <input className="input ltr text-center text-lg tracking-[0.4em]" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={5} value={toPersianDigits(form.data.code)} onChange={(e) => form.setData('code', toLatinDigits(e.target.value).replace(/\D/g, ''))} />
                    </Field>
                    <button className="btn-primary min-h-11" disabled={form.processing || form.data.code.length < 5}>{form.processing && <Loader2 size={16} className="animate-spin" />}ورود</button>
                    <div className="flex items-center justify-between text-[13px]">
                        <button type="button" className="btn-ghost" onClick={() => { setStep('mobile'); form.setData('code', ''); }}>تغییر شماره</button>
                        <button type="button" className="btn-ghost" disabled={left > 0 || form.processing} onClick={sendCode}>
                            {left > 0 ? `ارسال دوباره (${toPersianDigits(String(left))})` : 'ارسال دوباره کد'}
                        </button>
                    </div>
                </form>
            )}
        </>
    );
}
