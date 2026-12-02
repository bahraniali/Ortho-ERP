/**
 * Settings → «بسته‌ها» (roadmap phase 2.3, decisions/0013). Ortho Clinic is free; a clinic pays
 * from its wallet in the Ortho account only for the packages it wants. Prices and the charge live
 * in Ortho Core; this page lists what is on sale, what the clinic has, and buys.
 */
import { router, usePage } from '@inertiajs/react';
import { useMemo, useState } from 'react';
import { Badge, Card, EmptyState, PageHeader, StatusDot } from '@/Components/ui';
import CoreCacheNote, { type CoreCacheAge } from '@/Components/CoreCacheNote';
import WalletCard from '@/Components/WalletCard';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDate, faNum, toman } from '@/lib/format';
import type { SharedProps } from '@/types';

interface Plan { key: string; label: string; feature: string; quota_gb: number | null; prices: Array<{ months: number; price_rials: number }> }
interface Sub { id: string; plan: string; label: string; months: number; price_rials: number; starts_at: string; ends_at: string }
type View =
    | { state: 'off' }
    | { state: 'not_connected' }
    | { state: 'unreachable'; error: string; cached: CoreCacheAge | null }
    | { state: 'ready'; plans: Plan[]; subscriptions: Sub[]; balance_rials: number; storage: { used_bytes: number; quota_bytes: number | null; files: number } };

/** Bytes as people read them: «۱٫۲ گیگابایت». */
function faBytes(n: number): string {
    const units = ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت'];
    let v = n;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
    }
    return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(v)} ${units[i]}`;
}

/** One purchase key per page visit: a double click or a retry is charged once (Core's idempotency key). */
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).toLowerCase();

export default function Packages({ view }: { view: View }) {
    return (
        <AppLayout title="بسته‌ها">
            <PageHeader title="بسته‌ها" subtitle="ارتو کلینیک رایگان است؛ فقط بسته‌هایی را که لازم دارید از کیف پول مطب بخرید" />
            <div className="grid max-w-3xl gap-5">
                {view.state === 'off' && <Card><EmptyState title="اتصال به ارتو روی این سرور روشن نیست" /></Card>}
                {view.state === 'not_connected' && (
                    <Card><EmptyState title="کیف پول مطب هنوز وصل نیست">از «پیام‌رسانی و کیف پول» کیف پول را وصل کنید؛ بسته‌ها از همان کیف پول خریده می‌شوند.</EmptyState></Card>
                )}
                {view.state === 'unreachable' && (
                    <Card><StatusDot tone="bad">ارتو پاسخ نداد</StatusDot><p className="mt-2 text-[13px] text-muted">{view.error}. چند دقیقهٔ دیگر دوباره صفحه را باز کنید.</p><CoreCacheNote cached={view.cached} /></Card>
                )}
                {view.state === 'ready' && <Ready view={view} />}
            </div>
        </AppLayout>
    );
}

function Ready({ view }: { view: Extract<View, { state: 'ready' }> }) {
    const { errors } = usePage<SharedProps>().props;
    const key = useMemo(newKey, []);
    const [busy, setBusy] = useState(false);
    const buy = async (p: Plan, months: number, price: number) => {
        if (!(await ask(`«${p.label}» برای ${faNum(months)} ماه، ${toman(price)} از کیف پول مطب کم می‌شود. خرید شود؟`, { ok: 'خرید' }))) return;
        router.post(route('settings.packages.buy'), { plan: p.key, months, key: `${key}-${p.key}-${months}`.slice(0, 40) }, { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false) });
    };
    return (
        <>
            <WalletCard balanceRials={view.balance_rials} />
            <Card title="فضای ذخیرهٔ فایل‌ها">
                <p>{faBytes(view.storage.used_bytes)} از {view.storage.quota_bytes === null ? 'بدون سقف' : faBytes(view.storage.quota_bytes)}، {faNum(view.storage.files)} فایل</p>
                <p className="mt-1 text-[12px] text-muted">عکس‌ها و مدارک بیماران رمزگذاری‌شده در فضای ذخیرهٔ حساب ارتو نگه داشته می‌شوند.</p>
            </Card>
            {errors.package && <p role="alert" className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{errors.package}</p>}
            <Card title="بسته‌های شما" padded={false}>
                {view.subscriptions.length ? (
                    <ul className="divide-y divide-line">
                        {view.subscriptions.map((s) => {
                            const ahead = new Date(s.starts_at) > new Date();
                            return (
                                <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                                    <span className="min-w-0 flex-1 font-medium">{s.label}</span>
                                    <span className="text-[13px] text-muted">{faNum(s.months)} ماه، {toman(s.price_rials)}</span>
                                    <Badge tone={ahead ? 'gray' : 'ok'}>{ahead ? `از ${faDate(s.starts_at)}` : `تا ${faDate(s.ends_at)}`}</Badge>
                                </li>
                            );
                        })}
                    </ul>
                ) : <EmptyState title="هنوز بسته‌ای نخریده‌اید." />}
            </Card>
            <Card title="بسته‌های قابل خرید" padded={false}>
                {view.plans.length ? (
                    <ul className="divide-y divide-line">
                        {view.plans.map((p) => (
                            <li key={p.key} className="grid gap-2 px-4 py-3 sm:px-5">
                                <p className="font-medium">{p.label}</p>
                                <div className="flex flex-wrap gap-2">
                                    {p.prices.map((x) => (
                                        <button key={x.months} type="button" className="btn-secondary text-[13px]" disabled={busy} onClick={() => buy(p, x.months, x.price_rials)}>
                                            {faNum(x.months)} ماه، {toman(x.price_rials)}
                                        </button>
                                    ))}
                                </div>
                            </li>
                        ))}
                    </ul>
                ) : <EmptyState title="فعلاً بسته‌ای برای فروش نیست.">تا وقتی بسته‌ای فروخته نشود، همهٔ امکانات مطب رایگان باز است.</EmptyState>}
            </Card>
            <p className="text-[13px] text-muted">تمدید هر بسته از پایان دورهٔ فعلی آن شروع می‌شود. پرداخت آنلاین بیماران پس از فروش بستهٔ «مدیریت پرداخت آنلاین» فقط با همین بسته باز است؛ کارت‌به‌کارت و نقدی همیشه رایگان است.</p>
        </>
    );
}
