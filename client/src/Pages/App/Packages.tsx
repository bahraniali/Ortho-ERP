/** The patient app's packages: the clinic's active packages and capacity, and buying more by tiered price. */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import CapacityBanner from '@/Components/app/CapacityBanner';
import { Badge, Card, ChoiceCards, EmptyState, Field, NumberInput, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDate, faNum, toPersianDigits } from '@/lib/format';
import { CreditCard, Package } from '@/lib/icons';

interface Tier { up_to: number | null; unit_price: number }
interface Offer { min_quantity: number; max_quantity: number; presets: number[]; months: number[]; tiers: Tier[]; currency: string }
interface Mine {
    active: Array<{ id: number; quantity: number; used: number; starts_on: string; expires_on: string }>;
    capacity: { total: number; used: number; free_aligner: number };
}
interface CardTransfer { invoice_id: number; amount: number; card_number?: string; card_holder?: string; bank?: string; [k: string]: unknown }

/** Prices come from the lab in toman (IRT); anything else is shown with its code. */
const money = (n: number, currency: string) => `${faNum(n)} ${currency === 'IRT' ? 'تومان' : currency === 'IRR' ? 'ریال' : currency}`;

/** The tier a quantity falls in: the first whose up_to covers it; the open-ended one otherwise. */
export function tierFor(tiers: Tier[], quantity: number): Tier | null {
    return tiers.find((t) => t.up_to === null || quantity <= t.up_to) ?? tiers[tiers.length - 1] ?? null;
}

export default function Packages({ offer, mine, lab_error, card_transfer }: { offer: Offer | null; mine: Mine | null; lab_error: string | null; card_transfer: CardTransfer | null }) {
    return (
        <AppLayout title="بسته‌های اپلیکیشن بیمار">
            <PageHeader title="بسته‌های اپلیکیشن بیمار" subtitle="هر بسته برای تعدادی بیمار فعال در اپلیکیشن، به مدت یک سال. بیماران الاینر لابراتوار جایی از بسته نمی‌گیرند." />
            <div className="grid max-w-3xl gap-5">
                {mine && <CapacityBanner capacity={mine.capacity} showBuy={false} />}
                {card_transfer && <CardTransferCard t={card_transfer} currency={offer?.currency ?? 'IRT'} />}
                {offer ? <BuyCard offer={offer} /> : <EmptyState title="پیشنهاد بسته از لابراتوار نرسید">{lab_error ?? 'کمی بعد دوباره تلاش کنید.'}</EmptyState>}
                {mine && <MineCard mine={mine} />}
            </div>
        </AppLayout>
    );
}

function BuyCard({ offer }: { offer: Offer }) {
    const presets = offer.presets.filter((p) => p >= offer.min_quantity && p <= offer.max_quantity);
    const form = useForm({ quantity: presets[0] ?? offer.min_quantity, months: offer.months[0] ?? 12 });
    const [custom, setCustom] = useState(false);
    const q = Number(form.data.quantity);
    const valid = Number.isInteger(q) && q >= offer.min_quantity && q <= offer.max_quantity;
    const tier = valid ? tierFor(offer.tiers, q) : null;
    const total = tier ? tier.unit_price * q : null;
    const submit = (e: React.FormEvent) => {
        e.preventDefault();
        form.post(route('app.packages.buy'));
    };
    const presetOptions = [...presets.map((p) => ({ value: p, label: `${faNum(p)} بیمار`, hint: priceHint(offer, p) })), { value: -1, label: 'تعداد دیگر', hint: `از ${faNum(offer.min_quantity)} تا ${faNum(offer.max_quantity)}` }];
    return (
        <Card title={<span className="flex items-center gap-2"><Package size={18} />خرید بسته</span>}>
            <form className="grid gap-5" onSubmit={submit}>
                <Field label="برای چند بیمار؟" error={form.errors.quantity}>
                    <ChoiceCards columns={4} value={custom ? -1 : q} onChange={(v: number) => { if (v === -1) setCustom(true); else { setCustom(false); form.setData('quantity', v); } }} options={presetOptions} />
                    {custom && (
                        <div className="mt-3 max-w-xs">
                            <NumberInput className="input" value={form.data.quantity} min={offer.min_quantity} max={offer.max_quantity} onChange={(e) => form.setData('quantity', e.target.value === '' ? ('' as unknown as number) : Number(e.target.value))} autoFocus />
                        </div>
                    )}
                </Field>
                {offer.months.length > 1 && (
                    <Field label="مدت" error={form.errors.months}>
                        <ChoiceCards columns={3} value={form.data.months} onChange={(v: number) => form.setData('months', v)} options={offer.months.map((m) => ({ value: m, label: `${faNum(m)} ماه` }))} />
                    </Field>
                )}
                <div className="rounded-xl bg-canvas p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-muted">مبلغ بسته برای {faNum(form.data.months)} ماه</span>
                        <span className="text-lg font-bold tabular-nums">{total !== null ? money(total, offer.currency) : '—'}</span>
                    </div>
                    {tier && <p className="mt-1 text-[12px] text-faint">هر بیمار {money(tier.unit_price, offer.currency)}؛ با تعداد بیشتر، قیمت هر بیمار کمتر می‌شود.</p>}
                    {!valid && <p className="mt-1 text-[12px] text-bad">تعداد باید بین {faNum(offer.min_quantity)} و {faNum(offer.max_quantity)} باشد.</p>}
                </div>
                <TierTable tiers={offer.tiers} currency={offer.currency} current={tier} />
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-[12px] text-faint">پرداخت در درگاه زرین‌پال لابراتوار انجام می‌شود و به همین صفحه برمی‌گردید.</p>
                    <button type="submit" className="btn-primary" disabled={!valid || form.processing}><CreditCard size={18} />پرداخت و فعال‌سازی</button>
                </div>
            </form>
        </Card>
    );
}

function priceHint(offer: Offer, q: number): string {
    const t = tierFor(offer.tiers, q);
    return t ? money(t.unit_price * q, offer.currency) : '';
}

function TierTable({ tiers, currency, current }: { tiers: Tier[]; currency: string; current: Tier | null }) {
    let from = 1;
    return (
        <details className="text-[13px]">
            <summary className="cursor-pointer text-muted">پلکان قیمت</summary>
            <table className="data-table mt-2 w-full">
                <thead><tr><th>تعداد بیمار</th><th>قیمت هر بیمار</th></tr></thead>
                <tbody>
                    {tiers.map((t, i) => {
                        const label = t.up_to === null ? `${faNum(from)} و بیشتر` : `${faNum(from)} تا ${faNum(t.up_to)}`;
                        if (t.up_to !== null) from = t.up_to + 1;
                        return (
                            <tr key={i} className={t === current ? 'font-semibold text-brand-700' : ''}>
                                <td>{label}</td>
                                <td className="tabular-nums">{money(t.unit_price, currency)}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </details>
    );
}

function MineCard({ mine }: { mine: Mine }) {
    return (
        <Card title="بسته‌های من">
            {mine.active.length === 0 ? (
                <p className="text-muted">هنوز بسته‌ای ندارید. بیماران شما تا خرید بسته با حساب شخصی در اپلیکیشن می‌مانند.</p>
            ) : (
                <table className="data-table w-full">
                    <thead><tr><th>بسته</th><th>ظرفیت</th><th>در استفاده</th><th>شروع</th><th>پایان</th><th></th></tr></thead>
                    <tbody>
                        {mine.active.map((p) => {
                            const expired = new Date(p.expires_on) < new Date();
                            return (
                                <tr key={p.id}>
                                    <td className="tabular-nums">{toPersianDigits(`#${p.id}`)}</td>
                                    <td className="tabular-nums">{faNum(p.quantity)} بیمار</td>
                                    <td className="tabular-nums">{faNum(p.used)}</td>
                                    <td>{faDate(p.starts_on)}</td>
                                    <td>{faDate(p.expires_on)}</td>
                                    <td>{expired ? <Badge tone="warn">پایان‌یافته</Badge> : <Badge tone="ok">فعال</Badge>}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
        </Card>
    );
}

function CardTransferCard({ t, currency }: { t: CardTransfer; currency: string }) {
    return (
        <Card title="پرداخت کارت‌به‌کارت">
            <div className="grid gap-2">
                <p>پرداخت آنلاین لابراتوار فعال نیست. مبلغ <b className="tabular-nums">{money(t.amount, currency)}</b> را به کارت زیر بریزید و شماره‌ی صورت‌حساب <b className="tabular-nums">{toPersianDigits(String(t.invoice_id))}</b> را در توضیح واریز بنویسید؛ بسته پس از تأیید لابراتوار فعال می‌شود.</p>
                {t.card_number && <p className="ltr text-left font-mono text-lg tracking-wider">{String(t.card_number).replace(/(\d{4})(?=\d)/g, '$1 ')}</p>}
                {(t.card_holder || t.bank) && <p className="text-muted">{[t.card_holder, t.bank].filter(Boolean).join(' — ')}</p>}
            </div>
        </Card>
    );
}
