/**
 * «انتقال مطب ابری به این سرور» on a fresh clinic server: the code the cloud gave, then the move's progress
 * (tables, files, the mirror, the users) until it is done or failed (decisions/0367).
 */
import { router, useForm } from '@inertiajs/react';
import { useEffect, useState } from 'react';
import { Field, PasswordInput } from '@/Components/ui';
import { faNum, toLatinDigits } from '@/lib/format';
import { Loader2 } from '@/lib/icons';

/** The move's progress as the server reports it (domain/handover/moveIn.ts). */
export interface MoveProgress {
    phase: 'idle' | 'tables' | 'files' | 'finish' | 'mirror' | 'users' | 'done' | 'failed';
    clinicName: string | null;
    tablesDone: number;
    tablesTotal: number;
    rows: number;
    filesDone: number;
    filesTotal: number;
    filesMissing: number;
    message: string | null;
}

const PHASES: Record<MoveProgress['phase'], string> = {
    idle: '',
    tables: 'دریافت پرونده‌ها و داده‌ها',
    files: 'دریافت فایل‌های بیماران',
    finish: 'بررسی پایانی با نسخهٔ ابری',
    mirror: 'اتصال نسخهٔ ابری به این سرور',
    users: 'ساخت حساب‌های کارکنان',
    done: 'انتقال کامل شد',
    failed: 'انتقال کامل نشد',
};

/**
 * «انتقال مطب ابری به این سرور» (decisions/0367): on a fresh clinic server, take a clinic from the cloud with the
 * code its support gave, then follow the copy. When the server answers the status no more (it is installed), the
 * owner goes to the sign-in page.
 */
export default function MoveFromCloud({ needsKey, initial }: { needsKey: boolean; initial: MoveProgress }) {
    const [progress, setProgress] = useState(initial);
    const form = useForm({ install_key: '', url: 'https://', code: '', owner_mobile: '', owner_password: '', owner_password_confirm: '' });
    const working = !['idle', 'failed', 'done'].includes(progress.phase);

    useEffect(() => {
        if (!working) return;
        const timer = window.setInterval(async () => {
            const res = await fetch(route('install.move.status'), { headers: { Accept: 'application/json' } }).catch(() => null);
            // Installed: the install routes answer 404 from now on.
            if (res?.status === 404) return void (window.location.href = route('login'));
            if (res?.ok) setProgress((await res.json()) as MoveProgress);
        }, 2000);
        return () => window.clearInterval(timer);
    }, [working]);

    useEffect(() => {
        if (progress.phase === 'done') window.location.href = route('login');
    }, [progress.phase]);

    if (progress.phase !== 'idle' && progress.phase !== 'failed') return <Progress progress={progress} />;

    return (
        <form onSubmit={(e) => { e.preventDefault(); form.post(route('install.move'), { onSuccess: () => setProgress({ ...progress, phase: 'tables', message: null }) }); }} className="grid gap-4">
            <p className="text-[13px] text-muted">همهٔ پرونده‌ها و فایل‌های مطب از نسخهٔ ابری به این سرور می‌آید و از این پس این سرور نسخهٔ اصلی مطب است. در طول انتقال، نسخهٔ ابری فقط خواندنی است.</p>
            {progress.phase === 'failed' && <FailedMove message={progress.message} needsKey={needsKey} installKey={form.data.install_key} />}
            {needsKey && (
                <Field label="کد نصب" error={form.errors.install_key} hint="در خروجی برنامهٔ نصب آمده است.">
                    <input className="input ltr" value={form.data.install_key} onChange={(e) => form.setData('install_key', e.target.value)} />
                </Field>
            )}
            <Field label="نشانی نسخهٔ ابری" error={form.errors.url}>
                <input className="input ltr" dir="ltr" value={form.data.url} onChange={(e) => form.setData('url', e.target.value.trim())} />
            </Field>
            <Field label="کد انتقال" error={form.errors.code} hint="پشتیبانی ارتو این کد را برای مطب شما می‌سازد؛ یک روز اعتبار دارد.">
                <input className="input ltr font-mono" dir="ltr" placeholder="XXXX-XXXX-XXXX" value={form.data.code} onChange={(e) => form.setData('code', toLatinDigits(e.target.value).toUpperCase())} />
            </Field>
            <Field label="موبایل مدیر مطب" error={form.errors.owner_mobile} hint="همان شماره‌ای که مدیر با آن وارد نسخهٔ ابری می‌شود.">
                <input className="input ltr" inputMode="tel" value={form.data.owner_mobile} onChange={(e) => form.setData('owner_mobile', toLatinDigits(e.target.value))} />
            </Field>
            <Field label="رمز تازهٔ مدیر روی این سرور" error={form.errors.owner_password} hint="دست‌کم ۸ نویسه. دیگر کارکنان رمزشان را از مدیر می‌گیرند.">
                <PasswordInput autoComplete="new-password" value={form.data.owner_password} onChange={(v) => form.setData('owner_password', v)} />
            </Field>
            <Field label="تکرار رمز" error={form.errors.owner_password_confirm}>
                <PasswordInput autoComplete="new-password" value={form.data.owner_password_confirm} onChange={(v) => form.setData('owner_password_confirm', v)} />
            </Field>
            <button className="btn-primary min-h-11" disabled={form.processing}>{form.processing && <Loader2 size={16} className="animate-spin" />}شروع انتقال</button>
        </form>
    );
}

function Progress({ progress: p }: { progress: MoveProgress }) {
    return (
        <div className="grid gap-3" aria-live="polite">
            <p className="font-medium">{p.clinicName ? `انتقال «${p.clinicName}»` : 'انتقال مطب'}</p>
            <p className="flex items-center gap-2 text-[13px]"><Loader2 size={16} className="animate-spin" />{PHASES[p.phase]}</p>
            <p className="text-[13px] text-muted">
                جدول‌ها: {faNum(p.tablesDone)} از {faNum(p.tablesTotal)} · ردیف‌ها: {faNum(p.rows)} · فایل‌ها: {faNum(p.filesDone)} از {faNum(p.filesTotal)}
                {p.filesMissing > 0 && ` · ${faNum(p.filesMissing)} فایل در نسخهٔ ابری خوانده نشد`}
            </p>
            {p.message && <p className="text-[13px]">{p.message}</p>}
            <p className="text-[12px] text-muted">این صفحه را باز بگذارید؛ پس از پایان، صفحهٔ ورود باز می‌شود.</p>
        </div>
    );
}

/** A failed move: why, and the way to give it up (the cloud then works as before). Trying again is the form below. */
function FailedMove({ message, needsKey, installKey }: { message: string | null; needsKey: boolean; installKey: string }) {
    return (
        <div className="grid gap-2 rounded-lg bg-red-50 px-3 py-2 text-[13px] text-bad">
            <p>{message ?? PHASES.failed}</p>
            <p>با همان کد دوباره تلاش کنید، یا انتقال را لغو کنید تا مطب در نسخهٔ ابری مثل قبل کار کند.</p>
            <button
                type="button"
                className="btn-secondary justify-self-start"
                disabled={needsKey && !installKey}
                onClick={() => router.post(route('install.move.cancel'), { install_key: installKey }, { onSuccess: () => window.location.reload() })}
            >
                لغو انتقال
            </button>
        </div>
    );
}
