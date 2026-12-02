/**
 * The clinic's messaging wallet in Ortho Core (decisions/0008): whether it is connected, the
 * balance, what a message costs, and a link to top it up in Core. The money and the ledger live in
 * Core; this page only reads them, so nothing here can change a balance.
 */
import { useForm, usePage } from '@inertiajs/react';
import { Card, EmptyState, PageHeader, StatusDot } from '@/Components/ui';
import WalletCard from '@/Components/WalletCard';
import AppLayout from '@/Layouts/AppLayout';
import { toman } from '@/lib/format';
import { Message, Wallet } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Channels {
    sms: { available: boolean; price_per_part_rials: number | null };
    bale: { available: boolean; price_rials: number | null; join_url: string | null };
}
type WalletState =
    | { state: 'off' }
    | { state: 'not_connected' }
    | { state: 'unreachable'; error: string }
    | { state: 'connected'; account: { id: string; name: string; balance_rials: number; active: boolean }; channels: Channels };

export default function MessagingSettings({ wallet }: { wallet: WalletState }) {
    return (
        <AppLayout title="پیام‌رسانی و کیف پول">
            <PageHeader title="پیام‌رسانی و کیف پول" subtitle="پیامک و پیام بله به بیماران از کیف پول مطب در حساب ارتو پرداخت می‌شود" />
            <div className="grid max-w-2xl gap-5">
                {wallet.state === 'off' && (
                    <Card>
                        <EmptyState title="اتصال به ارتو روی این سرور روشن نیست">
                            پیام‌رسانی کد و رمز برنامه در ارتو (ORTHO_CORE_CLIENT_ID و ORTHO_CORE_CLIENT_SECRET) را لازم دارد. راهنمای نصب، بخش «اتصال به ارتو» را ببینید.
                        </EmptyState>
                    </Card>
                )}
                {wallet.state === 'not_connected' && <ConnectCard />}
                {wallet.state === 'unreachable' && (
                    <Card title="وضعیت">
                        <StatusDot tone="bad">ارتو پاسخ نداد</StatusDot>
                        <p className="mt-2 text-[13px] text-muted">{wallet.error}. چند دقیقهٔ دیگر دوباره صفحه را باز کنید.</p>
                    </Card>
                )}
                {wallet.state === 'connected' && <ConnectedCards wallet={wallet} />}
            </div>
        </AppLayout>
    );
}

/** One button: open the clinic's account in Core, owned by the person pressing it. */
function ConnectCard() {
    const form = useForm({});
    const { errors } = usePage<SharedProps>().props;
    return (
        <Card title="وصل‌کردن کیف پول">
            <p className="text-[14px] leading-7 text-muted">
                با این کار برای مطب یک کیف پول در حساب ارتو ساخته می‌شود و به حساب ارتوی <strong className="text-ink">شما</strong> سپرده می‌شود: شما آن را در core.ortho.ir می‌بینید و شارژ می‌کنید. هزینهٔ هر پیام هنگام ارسال از آن کم می‌شود و اگر پیام نرسد برمی‌گردد.
            </p>
            {errors.core && <p className="mt-3 text-[13px] text-bad">{errors.core}</p>}
            <div className="mt-4 flex justify-end">
                <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('settings.messaging.connect'), { preserveScroll: true })}>
                    <Wallet size={18} />وصل‌کردن کیف پول
                </button>
            </div>
        </Card>
    );
}

function ConnectedCards({ wallet }: { wallet: Extract<WalletState, { state: 'connected' }> }) {
    const { account, channels } = wallet;
    const sms = channels.sms.price_per_part_rials;
    return (
        <>
            <WalletCard balanceRials={account.balance_rials}>
                {!account.active && <p className="mt-2"><StatusDot tone="bad">این کیف پول در ارتو غیرفعال شده است؛ پیامی فرستاده نمی‌شود.</StatusDot></p>}
                {account.balance_rials === 0 && account.active && <p className="mt-2 text-[13px] text-warn">تا کیف پول شارژ نشود پیامی فرستاده نمی‌شود.</p>}
            </WalletCard>
            <Card title="قیمت‌ها">
                <ul className="grid gap-2 text-[14px]">
                    <li className="flex items-center gap-2">
                        <Message size={16} className="text-muted" />
                        {channels.sms.available && sms ? <>پیامک: هر بخش {toman(sms)} (هر بخش ۷۰ نویسهٔ فارسی)</> : <StatusDot tone="idle">پیامک فعلاً در ارتو در دسترس نیست</StatusDot>}
                    </li>
                    <li className="flex items-center gap-2">
                        <Message size={16} className="text-muted" />
                        {channels.bale.available && channels.bale.price_rials !== null ? <>بله: هر پیام {toman(channels.bale.price_rials)}، برای بیمارانی که شماره‌شان را به ربات ارتو داده‌اند</> : <StatusDot tone="idle">پیام بله فعلاً ارائه نمی‌شود؛ همه با پیامک می‌رود</StatusDot>}
                    </li>
                </ul>
                {channels.bale.available && channels.bale.join_url && (
                    <p className="mt-3 text-[13px] text-muted">
                        بیماران با این نشانی پیام‌های مطب را در بله می‌گیرند: <a className="ltr text-brand-700" href={channels.bale.join_url} target="_blank" rel="noreferrer">{channels.bale.join_url}</a>
                    </p>
                )}
            </Card>
        </>
    );
}
