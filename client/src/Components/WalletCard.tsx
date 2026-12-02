/**
 * The clinic's wallet balance with an online top-up, shown on every page that spends from it
 * (messaging, packages, modules). The doctor pays without leaving the clinic (owner's decision
 * 2026-10-25): the server asks Ortho Core for a ZarinPal payment and Core brings the browser back.
 * Amounts are typed in toman and sent in rials, as everywhere on the server.
 */
import { router, usePage } from '@inertiajs/react';
import { type ReactNode, useState } from 'react';
import { Card } from '@/Components/ui';
import { faNum, toLatinDigits, toman } from '@/lib/format';
import { Wallet } from '@/lib/icons';
import type { SharedProps } from '@/types';

/** Ready-made amounts in toman; most clinics top up in round figures. */
const PRESETS = [100_000, 500_000, 1_000_000];

export default function WalletCard({ balanceRials, children }: { balanceRials: number; children?: ReactNode }) {
    const { errors } = usePage<SharedProps>().props;
    const [tomans, setTomans] = useState('');
    const [busy, setBusy] = useState(false);
    const pay = (amountToman: number) => router.post(route('settings.wallet.topup'), { amount: amountToman * 10 }, { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false) });
    const typed = Number(toLatinDigits(tomans).replace(/[^0-9]/g, ''));
    return (
        <Card title="کیف پول مطب">
            <p className="text-2xl font-bold">{toman(balanceRials)}</p>
            {children}
            <div className="mt-4 grid gap-2">
                <p className="text-[13px] text-muted">شارژ آنلاین با درگاه زرین‌پال؛ پس از پرداخت به همین مطب برمی‌گردید.</p>
                <div className="flex flex-wrap gap-2">
                    {PRESETS.map((t) => (
                        <button key={t} type="button" className="btn-secondary text-[13px]" disabled={busy} onClick={() => pay(t)}>{faNum(t)} تومان</button>
                    ))}
                </div>
                <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (typed > 0) pay(typed); }}>
                    <input className="input w-40" inputMode="numeric" placeholder="مبلغ دلخواه (تومان)" aria-label="مبلغ به تومان" value={tomans} onChange={(e) => setTomans(e.target.value)} />
                    <button type="submit" className="btn-primary text-[13px]" disabled={busy || typed <= 0}><Wallet size={16} />شارژ</button>
                </form>
                {errors.amount && <p role="alert" className="text-[13px] text-bad">{errors.amount}</p>}
            </div>
        </Card>
    );
}
