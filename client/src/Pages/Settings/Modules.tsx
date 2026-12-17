/**
 * Settings → «امکانات» (decisions/0017). The Ortho platform opens its modules step by step; this
 * page lists the ones opened to this clinic. A free one is turned on with one tap, a priced one is
 * bought from the clinic's wallet. Ortho Core decides what is open, the price and the charge.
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

interface Module {
    key: string;
    label: string;
    pitch: string;
    state: 'active' | 'available' | 'not_for_residents';
    via: 'pilot' | 'free' | 'package' | 'lab_free' | 'ortho_ir_free' | null;
    plan: string | null;
    prices: Array<{ months: number; price_rials: number }>;
    ends_at: string | null;
}
type View = { state: 'off' } | { state: 'not_connected' } | { state: 'unreachable'; cached: CoreCacheAge | null } | { state: 'ready'; modules: Module[]; balance_rials: number };

/** One purchase key per page visit: a double click or a retry is charged once (Core's idempotency key). */
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).toLowerCase();

export default function Modules({ view }: { view: View }) {
    return (
        <AppLayout title="امکانات">
            <PageHeader title="امکانات" subtitle="امکانات ارتو مرحله به مرحله باز می‌شوند؛ هر کدام را که لازم دارید روشن کنید" />
            <div className="grid max-w-3xl gap-5">
                {view.state === 'off' && <Card><EmptyState title="اتصال به ارتو روی این سرور روشن نیست" /></Card>}
                {view.state === 'not_connected' && (
                    <Card><EmptyState title="کیف پول مطب هنوز وصل نیست">از «پیام‌رسانی و کیف پول» کیف پول را وصل کنید؛ امکانات به همان حساب فعال می‌شوند.</EmptyState></Card>
                )}
                {view.state === 'unreachable' && <Card><StatusDot tone="bad">ارتو پاسخ نداد</StatusDot><p className="mt-2 text-[13px] text-muted">چند دقیقهٔ دیگر دوباره صفحه را باز کنید.</p><CoreCacheNote cached={view.cached} /></Card>}
                {view.state === 'ready' && <Ready view={view} />}
            </div>
        </AppLayout>
    );
}

function Ready({ view }: { view: Extract<View, { state: 'ready' }> }) {
    const { errors } = usePage<SharedProps>().props;
    const key = useMemo(newKey, []);
    const [busy, setBusy] = useState(false);
    const options = { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false) };
    const activate = (m: Module) => router.post(route('settings.modules.activate', m.key), {}, options);
    const buy = async (m: Module, months: number, price: number) => {
        if (!(await ask(`«${m.label}» برای ${faNum(months)} ماه، ${toman(price)} از کیف پول مطب کم می‌شود. فعال شود؟`, { ok: 'خرید و فعال‌سازی' }))) return;
        router.post(route('settings.modules.buy'), { plan: m.plan, months, key: `${key}-${m.key}-${months}`.slice(0, 40) }, options);
    };
    return (
        <>
            <WalletCard balanceRials={view.balance_rials} />
            {errors.module && <p role="alert" className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{errors.module}</p>}
            {errors.package && <p role="alert" className="rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{errors.package}</p>}
            <Card padded={false}>
                {view.modules.length ? (
                    <ul className="divide-y divide-line">
                        {view.modules.map((m) => (
                            <li key={m.key} className="grid gap-2 px-4 py-4 sm:px-5">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="flex-1 font-medium">{m.label}</span>
                                    <ModuleBadge module={m} />
                                </div>
                                <p className="text-[13px] text-muted">{m.pitch}</p>
                                {m.state === 'available' && !m.prices.length && (
                                    <div><button type="button" className="btn-primary text-[13px]" disabled={busy} onClick={() => activate(m)}>فعال‌سازی رایگان</button></div>
                                )}
                                {m.state === 'available' && m.prices.length > 0 && (
                                    <div className="flex flex-wrap gap-2">
                                        {m.prices.map((x) => (
                                            <button key={x.months} type="button" className="btn-secondary text-[13px]" disabled={busy} onClick={() => buy(m, x.months, x.price_rials)}>
                                                {faNum(x.months)} ماه، {toman(x.price_rials)}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                ) : <EmptyState title="هنوز امکانی برای مطب شما باز نشده است." />}
            </Card>
        </>
    );
}

function ModuleBadge({ module: m }: { module: Module }) {
    if (m.state === 'not_for_residents') return <Badge tone="gray">برای رزیدنت‌ها نیست</Badge>;
    if (m.state === 'available') return <Badge tone="gray">خاموش</Badge>;
    if (m.via === 'lab_free') return <Badge tone="ok">فعال (رایگان برای پزشکان لابراتوار)</Badge>;
    if (m.via === 'ortho_ir_free') return <Badge tone="ok">فعال (رایگان برای پزشکان ارتو ایران)</Badge>;
    if (m.via === 'pilot') return <Badge tone="ok">فعال (آزمایشی)</Badge>;
    if (m.via === 'package' && m.ends_at) return <Badge tone="ok">فعال تا {faDate(m.ends_at)}</Badge>;
    return <Badge tone="ok">فعال</Badge>;
}
