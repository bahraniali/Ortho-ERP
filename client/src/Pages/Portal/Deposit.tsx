/**
 * What a patient sees after tapping the deposit link of a consultation (decisions/0308): the one visit, the deposit
 * still due and «پرداخت» through the clinic's gateway while the visit is upcoming. No sign-in; the signed link is the
 * permission. The gateway brings the patient back here with `?payment=<state>`.
 */
import { useForm, usePage } from '@inertiajs/react';
import GuestLayout from '@/Layouts/GuestLayout';
import { toman, toPersianDigits } from '@/lib/format';
import { CheckCircle2, Phone, Wallet } from '@/lib/icons';
import type { SharedProps } from '@/types';

interface Props {
    token: string;
    clinic: { name: string; phone: string | null };
    visit: { first_name: string; type: string; when: string };
    /** Rials still due of the deposit. */
    due: number;
    payable: boolean;
    upcoming: boolean;
    outcome: 'paid' | 'paid_late' | 'failed' | 'checking' | null;
}

const OUTCOMES: Record<string, { ok: boolean; text: string }> = {
    paid: { ok: true, text: 'بیعانه پرداخت شد. منتظر دیدارتان هستیم.' },
    paid_late: { ok: true, text: 'پرداخت انجام شد؛ پذیرش مطب برای نوبت با شما تماس می‌گیرد.' },
    checking: { ok: false, text: 'نتیجهٔ پرداخت هنوز از درگاه نرسیده است. اگر مبلغ کسر شده، چند دقیقه دیگر صفحه را تازه کنید.' },
    failed: { ok: false, text: 'پرداخت انجام نشد. در صورت کسر مبلغ، تا ۷۲ ساعت به حساب شما برمی‌گردد.' },
};

export default function Deposit({ token, clinic, visit, due, payable, upcoming, outcome }: Props) {
    const form = useForm({});
    const { errors } = usePage<SharedProps>().props;
    const told = outcome ? OUTCOMES[outcome] : null;
    return (
        <GuestLayout title="بیعانهٔ نوبت مشاوره">
            <p className="text-[13px] text-muted">{clinic.name}</p>
            <h2 className="mt-1 text-lg font-bold">نوبت مشاورهٔ {visit.first_name}</h2>
            <dl className="mt-4 grid gap-3 text-[14px]">
                <div><dt className="text-faint">زمان</dt><dd className="font-medium">{visit.when}</dd></div>
                <div><dt className="text-faint">نوع</dt><dd className="font-medium">{visit.type}</dd></div>
                {due > 0 && <div><dt className="text-faint">بیعانه</dt><dd className="font-medium">{toman(due)}</dd></div>}
            </dl>
            {told && <p role={told.ok ? 'status' : 'alert'} className={`mt-4 rounded-xl px-3 py-2 text-[13px] ${told.ok ? 'bg-mint text-mint-ink' : 'bg-peach text-peach-ink'}`}>{told.text}</p>}
            {Object.values(errors)[0] && <p role="alert" className="mt-4 rounded-xl bg-peach px-3 py-2 text-[13px] text-peach-ink">{Object.values(errors)[0]}</p>}
            <div className="mt-5 grid gap-2">
                {payable ? (
                    <button type="button" className="btn-primary min-h-11" disabled={form.processing} onClick={() => form.post(`/d/${token}/pay`)}><Wallet size={18} />پرداخت {toman(due)}</button>
                ) : due <= 0 ? (
                    <p className="flex items-center gap-2 text-[14px] text-ok"><CheckCircle2 size={18} />بیعانهٔ این نوبت پرداخت شده است.</p>
                ) : (
                    <p className="text-[13px] text-muted">{upcoming ? 'پرداخت آنلاین اکنون ممکن نیست؛ با مطب تماس بگیرید.' : 'این نوبت دیگر پیش رو نیست؛ با مطب تماس بگیرید.'}</p>
                )}
            </div>
            {clinic.phone && (
                <a className="btn-ghost mt-3 min-h-11 w-full" href={`tel:${clinic.phone}`}><Phone size={18} /><span className="ltr">{toPersianDigits(clinic.phone)}</span></a>
            )}
        </GuestLayout>
    );
}
