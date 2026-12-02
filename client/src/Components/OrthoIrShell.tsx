/**
 * The frame of every «ارتو» page (decisions/0032): the title, the tabs the user's Ortho.ir role
 * has, the link to the public page, and — when Ortho.ir's data cannot be shown — a Persian
 * explanation of why (`ortho.state`) instead of the page. Ortho.ir decides each user's rights;
 * the tabs only hide what that role never has there.
 */
import { Link } from '@inertiajs/react';
import type { ReactNode } from 'react';
import { Card, EmptyState, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { Globe, Save } from '@/lib/icons';

/** The user's role on Ortho.ir. */
export type OrthoIrRole = 'professional' | 'clinic_manager' | 'secretary';

/** What every «ارتو» page gets from the server: `state` and, when `ok`, who the user is there. */
export interface OrthoIrFrame {
    state: 'ok' | 'off' | 'no_account' | 'resident' | 'not_linked' | 'forbidden' | 'unreachable';
    me?: { role: OrthoIrRole; name: string | null; public_url: string | null };
}

const TABS: Array<{ route: string; label: string; roles: OrthoIrRole[] }> = [
    { route: 'ortho_ir.home', label: 'نمای کلی و نظرها', roles: ['professional', 'clinic_manager', 'secretary'] },
    { route: 'ortho_ir.profile', label: 'صفحهٔ عمومی', roles: ['professional', 'clinic_manager'] },
    { route: 'ortho_ir.schedule', label: 'برنامهٔ مطب', roles: ['professional', 'secretary'] },
    { route: 'ortho_ir.booking', label: 'تنظیمات نوبت‌دهی', roles: ['professional', 'clinic_manager'] },
    { route: 'ortho_ir.bookings', label: 'نوبت‌ها', roles: ['professional', 'clinic_manager', 'secretary'] },
    { route: 'ortho_ir.leads', label: 'درخواست‌ها', roles: ['professional', 'clinic_manager', 'secretary'] },
    { route: 'ortho_ir.affiliations', label: 'همکاری با کلینیک', roles: ['professional', 'clinic_manager'] },
    { route: 'ortho_ir.secretaries', label: 'منشی‌ها', roles: ['professional'] },
    { route: 'ortho_ir.keys', label: 'اتصال نرم‌افزار', roles: ['professional', 'clinic_manager'] },
];

const ROLE_NAMES: Record<OrthoIrRole, string> = { professional: 'پزشک', clinic_manager: 'مدیر کلینیک', secretary: 'منشی' };

/** One «ارتو» page: tabs and header around `children`, or the state's explanation. */
export default function OrthoIrShell({ ortho, title, children }: { ortho: OrthoIrFrame; title: string; children: ReactNode }) {
    const me = ortho.me;
    return (
        <AppLayout title={`ارتو — ${title}`}>
            <PageHeader
                title={title}
                subtitle={me ? `${me.name ?? ''} در ortho.ir، به‌عنوان ${ROLE_NAMES[me.role]}` : 'کار شما در ortho.ir، از همین‌جا'}
                actions={me?.public_url ? <a href={me.public_url} target="_blank" rel="noopener noreferrer" className="btn-secondary"><Globe size={18} />دیدن صفحه در ارتو</a> : undefined}
            />
            {me && (
                <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="بخش‌های ارتو">
                    {TABS.filter((t) => t.roles.includes(me.role)).map((t) => {
                        const active = route().current(t.route);
                        return (
                            <Link key={t.route} href={route(t.route)} aria-current={active ? 'page' : undefined}
                                className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[14px] ${active ? 'border-brand-600 font-semibold text-brand-700' : 'border-transparent text-muted hover:text-ink'}`}>
                                {t.label}
                            </Link>
                        );
                    })}
                </nav>
            )}
            {ortho.state === 'ok' ? children : <StateCard ortho={ortho} />}
        </AppLayout>
    );
}

/** Why Ortho.ir's data is not shown, and what the person can do about it. */
function StateCard({ ortho }: { ortho: OrthoIrFrame }) {
    return <Card className="max-w-2xl" padded={false}>{ortho.state === 'ok' ? null : STATES[ortho.state]()}</Card>;
}

const STATES: Record<Exclude<OrthoIrFrame['state'], 'ok'>, () => ReactNode> = {
    not_linked: () => (
        <div className="p-5 sm:p-6">
            <p className="font-semibold">شما هنوز در ارتو صفحه‌ای ندارید</p>
            <p className="mt-2 text-muted">ortho.ir جایی است که بیماران متخصص ارتودنسی را پیدا می‌کنند و مشاورهٔ اول می‌گیرند. وقتی صفحهٔ شما در ارتو به همین حساب وصل شود، نوبت‌ها، درخواست‌ها، برنامهٔ مطب و نظرهای بیماران همین‌جا می‌آید.</p>
            <ol className="mt-3 list-decimal space-y-1 ps-5 text-[14px] leading-7 text-muted">
                <li>در ortho.ir نام خود را جست‌وجو کنید. اگر صفحه‌ای به نام شما هست، در آن «ادعای مالکیت پروفایل» را بزنید و شمارهٔ نظام پزشکی را وارد کنید.</li>
                <li>اگر صفحه‌ای ندارید، از پشتیبانی ارتو بخواهید برایتان بسازد.</li>
                <li>شمارهٔ موبایلی که به ارتو می‌دهید باید همان شمارهٔ ورود شما به همین مطب باشد؛ پس از تأیید تیم ارتو این بخش خودبه‌خود باز می‌شود.</li>
            </ol>
            <p className="mt-3 text-[13px] text-faint">منشی‌ها: پزشک باید شما را با همین شماره در بخش «منشی‌ها» اضافه کند.</p>
        </div>
    ),
    resident: () => <EmptyState title="ارتو برای رزیدنت‌ها صفحه‌ای ندارد">صفحهٔ عمومی و نوبت‌دهی ارتو فقط برای متخصصان ارتودنسی است. پس از اتمام دوره، از پشتیبانی ارتو بخواهید نوع حساب شما را به‌روز کند.</EmptyState>,
    no_account: () => <EmptyState title="حساب ارتوی شما هنوز آماده نیست">برای کار در ارتو، حساب یکپارچهٔ ارتوی شما لازم است. چند دقیقه دیگر دوباره سر بزنید؛ اگر باز همین پیام بود، به پشتیبانی بگویید.</EmptyState>,
    off: () => <EmptyState title="اتصال به ارتو راه‌اندازی نشده است">نشانی و کلید ارتو را تیم ارتو برای این سرور تنظیم می‌کند. لطفاً به پشتیبانی خبر دهید.</EmptyState>,
    forbidden: () => <EmptyState title="این بخش برای نقش شما در ارتو نیست">ارتو این بخش را برای نقش شما باز نمی‌کند.</EmptyState>,
    unreachable: () => <EmptyState title="ارتو پاسخ نداد">چند دقیقه دیگر صفحه را دوباره باز کنید. کار شما در مطب بدون ارتو ادامه دارد.</EmptyState>,
};

/** The save button of an «ارتو» form, with Ortho.ir's general refusal (`errors.ortho_ir`) beside it. */
export function SaveBar({ error, busy, onSave }: { error?: string; busy: boolean; onSave: () => void }) {
    return (
        <div className="flex flex-wrap items-center justify-end gap-3">
            {error && <p className="text-bad">{error}</p>}
            <button type="button" className="btn-primary" disabled={busy} onClick={onSave}><Save size={18} />ذخیره در ارتو</button>
        </div>
    );
}

/** Ortho.ir's general refusal of a write (not tied to a field), from a form's errors. */
export const refusal = (errors: object): string | undefined => (errors as Record<string, string>).ortho_ir;
