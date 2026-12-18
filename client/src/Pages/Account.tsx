import { router, useForm, usePage } from '@inertiajs/react';
import { Card, Field, PageHeader, PasswordInput, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDateTime, toPersianDigits } from '@/lib/format';
import { Building2, Key, Loader2, Team } from '@/lib/icons';
import type { SharedProps } from '@/types';

/** The person's link to Ortho Space (decisions/0027); made from Space, removable here. */
interface SpaceLink { enabled: boolean; linked: boolean; username: string | null; linked_at: string | null; url: string | null }

/** «مطب اصلی» (decisions/0393): which of one's clinics receives the enquiries sent to one's own office on Ortho.ir. */
interface MainOffice { choices: { clinicId: number; name: string }[]; clinicId: number | null; chosen: boolean }

/**
 * One's own account: who is signed in, the password for signing in without SMS, and the Ortho
 * Space link. With sign-in through Ortho Core (`core`) the password is kept there and works in
 * every Ortho app (decisions/0031); the current one is asked for even when the clinic has no
 * record of it, since it may have been set in another app.
 */
export default function Account({ password_changed_at, has_password, core, space, mainOffice }: { password_changed_at: string | null; has_password: boolean; core: boolean; space: SpaceLink; mainOffice: MainOffice | null }) {
    const { auth, flash } = usePage<SharedProps>().props;
    const form = useForm({ current: '', password: '', confirm: '' });
    const has = has_password;
    const submit = () => form.put(route('account.password'), { preserveScroll: true, onSuccess: () => form.reset(), onError: () => form.reset('current') });
    return (
        <AppLayout title="حساب من">
            <PageHeader title="حساب من" subtitle={<>{auth!.user.name}، <span className="ltr inline-block">{toPersianDigits(auth!.user.mobile)}</span></>} />
            <Card title={<span className="flex items-center gap-2"><Key size={16} />رمز عبور</span>} className="max-w-lg">
                <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="grid gap-4">
                    {flash.error && <p role="alert" className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{flash.error}</p>}
                    <p className="text-[13px] text-muted">{has ? (password_changed_at ? `آخرین تغییر: ${faDateTime(password_changed_at)}` : 'رمز عبور دارید.') : 'هنوز رمزی ندارید. با رمز عبور، بدون پیامک وارد می‌شوید.'}</p>
                    {core && <p className="text-[13px] text-muted">این رمز در حساب ارتوی شما نگه داشته می‌شود و در همهٔ سامانه‌های ارتو به کار می‌رود.</p>}
                    {(has || core) && (
                        <Field label="رمز فعلی" hint={has ? undefined : 'اگر هیچ‌جا رمزی نگذاشته‌اید، خالی بگذارید.'} error={form.errors.current}>
                            <PasswordInput autoComplete="current-password" value={form.data.current} onChange={(v) => form.setData('current', v)} />
                        </Field>
                    )}
                    <Field label="رمز جدید" hint="دست‌کم ۸ نویسه" error={form.errors.password}>
                        <PasswordInput autoComplete="new-password" value={form.data.password} onChange={(v) => form.setData('password', v)} />
                    </Field>
                    <Field label="تکرار رمز جدید" error={form.errors.confirm}>
                        <PasswordInput autoComplete="new-password" value={form.data.confirm} onChange={(v) => form.setData('confirm', v)} />
                    </Field>
                    <div className="flex justify-end">
                        <button className="btn-primary min-h-11" disabled={form.processing || !form.data.password}>{form.processing && <Loader2 size={16} className="animate-spin" />}ذخیره رمز</button>
                    </div>
                </form>
            </Card>
            {mainOffice && <MainOfficeCard office={mainOffice} />}
            {space.enabled && <SpaceCard space={space} />}
        </AppLayout>
    );
}

function SpaceCard({ space }: { space: SpaceLink }) {
    const unlink = async () => {
        if (await ask('اتصال حساب اسپیس به مطب برداشته شود؟ اسپیس دیگر مشخصات مطب شما را نشان نمی‌دهد.', { ok: 'برداشتن اتصال', danger: true })) router.delete(route('account.space.unlink'), { preserveScroll: true });
    };
    return (
        <Card title={<span className="flex items-center gap-2"><Team size={16} />ارتو اسپیس</span>} className="mt-5 max-w-lg">
            {space.linked ? (
                <>
                    <p className="text-[14px]"><StatusDot tone="ok">به حساب اسپیس {space.username ? <span className="ltr inline-block">@{space.username}</span> : 'شما'} وصل است</StatusDot></p>
                    <p className="mt-2 text-[13px] leading-6 text-muted">اسپیس نام شما و نام و شهر مطب‌هایتان را در پروفایل اعضا نشان می‌دهد. هیچ اطلاعاتی از بیماران به اسپیس نمی‌رود. از {faDateTime(space.linked_at)}.</p>
                    <div className="mt-3 flex justify-end"><button type="button" className="btn-ghost text-bad" onClick={unlink}>برداشتن اتصال</button></div>
                </>
            ) : (
                <p className="text-[13px] leading-6 text-muted">
                    برای نشان دادن مطبتان در پروفایل اسپیس، در {space.url ? <a href={space.url} className="text-brand-700 hover:underline" target="_blank" rel="noreferrer">اسپیس</a> : 'اسپیس'} صفحهٔ «حساب‌های متصل» را باز کنید و «مطب ارتو» را با همین شمارهٔ موبایل وصل کنید.
                </p>
            )}
        </Card>
    );
}

/** The clinic that receives one's own-office enquiries from Ortho.ir; one enquiry is never copied into two clinics. */
function MainOfficeCard({ office }: { office: MainOffice }) {
    const first = office.choices[0];
    const save = (value: string) => router.put(route('account.main_office'), { clinic_id: value }, { preserveScroll: true });
    return (
        <Card title={<span className="flex items-center gap-2"><Building2 size={16} />مطب اصلی</span>} className="mt-5 max-w-lg">
            <p className="mb-3 text-[13px] leading-6 text-muted">
                درخواستی که بیمار در ارتو برای مطب شخصی شما می‌فرستد (نه برای یک کلینیک) فقط به این مطب می‌آید. درخواست‌هایی که بیمار برای یک کلینیک فرستاده به همان کلینیک می‌رود.
            </p>
            <Field label="مطب اصلی">
                <select className="input" value={office.chosen && office.clinicId ? String(office.clinicId) : ''} onChange={(e) => save(e.target.value)}>
                    <option value="">پیش‌فرض: {first.name} (اولین مطبی که ساخته شده)</option>
                    {office.choices.map((c) => <option key={c.clinicId} value={String(c.clinicId)}>{c.name}</option>)}
                </select>
            </Field>
        </Card>
    );
}
