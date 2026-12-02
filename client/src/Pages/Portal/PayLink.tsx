/**
 * What a patient sees after tapping «لینک پرداخت» from the clinic (decisions/0351, owner's decision 2026-11-15): the
 * amount still asked of their balance and «پرداخت» through the clinic's own gateway while the link is open. No
 * sign-in; the signed link is the permission for this one link. The gateway brings the patient back here with
 * `?payment=<state>`. Never shows more than the first name and the amount.
 */
import { useForm, usePage } from '@inertiajs/react';
import GuestLayout from '@/Layouts/GuestLayout';
import { toman, toPersianDigits } from '@/lib/format';
import { CheckCircle2, Phone, Wallet } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Props {
    token: string;
    clinic: { name: string; phone: string | null };
    first_name: string;
    /** Rials still asked: the link's amount, capped by what is owed now. */
    amount: number;
    state: 'open' | 'paid' | 'expired' | 'cancelled';
    payable: boolean;
    outcome: 'paid' | 'paid_late' | 'failed' | 'checking' | null;
}

const OUTCOMES: Record<string, { ok: boolean; text: string }> = {
    paid: { ok: true, text: 'پرداخت انجام شد. سپاس از شما.' },
    paid_late: { ok: true, text: 'پرداخت انجام شد. سپاس از شما.' },
    checking: { ok: false, text: 'نتیجهٔ پرداخت هنوز از درگاه نرسیده است. اگر مبلغ کسر شده، چند دقیقه دیگر صفحه را تازه کنید.' },
    failed: { ok: false, text: 'پرداخت انجام نشد. در صورت کسر مبلغ، تا ۷۲ ساعت به حساب شما برمی‌گردد.' },
};

const CLOSED: Record<Props['state'], string> = {
    open: 'پرداخت آنلاین اکنون ممکن نیست؛ با مطب تماس بگیرید.',
    paid: 'این لینک پرداخت شده است.',
    expired: 'مهلت این لینک گذشته است؛ برای لینک تازه با مطب تماس بگیرید.',
    cancelled: 'این لینک لغو شده است؛ با مطب تماس بگیرید.',
};

export default function PayLink({ token, clinic, first_name, amount, state, payable, outcome }: Props) {
    const form = useForm({});
    const { errors } = usePage<SharedProps>().props;
    const told = outcome ? OUTCOMES[outcome] : null;
    const error = Object.values(errors)[0];
    return (
        <GuestLayout title="پرداخت به مطب">
            <p className="text-[13px] text-muted">{clinic.name}</p>
            <h2 className="mt-1 text-lg font-bold">{first_name} عزیز</h2>
            {amount > 0 && state === 'open' && <p className="mt-3 text-[14px]">مبلغ پرداخت از حساب شما: <span className="font-bold">{toman(amount)}</span></p>}
            {told && <p role={told.ok ? 'status' : 'alert'} className={`mt-4 rounded-xl px-3 py-2 text-[13px] ${told.ok ? 'bg-mint text-mint-ink' : 'bg-peach text-peach-ink'}`}>{told.text}</p>}
            {error && <p role="alert" className="mt-4 rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{error}</p>}
            <div className="mt-5 grid gap-2">
                {payable ? (
                    <button type="button" className="btn-primary min-h-11" disabled={form.processing} onClick={() => form.post(`/pay/${token}/go`)}><Wallet size={18} />پرداخت {toman(amount)}</button>
                ) : state === 'paid' || (state === 'open' && amount <= 0) ? (
                    <p className="flex items-center gap-2 text-[14px] text-ok"><CheckCircle2 size={18} />{state === 'paid' ? CLOSED.paid : 'بدهی‌ای برای پرداخت نمانده است.'}</p>
                ) : (
                    <p className="text-[13px] text-muted">{CLOSED[state]}</p>
                )}
            </div>
            {clinic.phone && (
                <a className="btn-ghost mt-3 min-h-11 w-full" href={`tel:${clinic.phone}`}><Phone size={18} /><span className="ltr">{toPersianDigits(clinic.phone)}</span></a>
            )}
        </GuestLayout>
    );
}
