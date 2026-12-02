/**
 * The consultation's line in the booking form (decisions/0308): its fee, the documents its treatments still need
 * («OPG را بیاورید/بفرستید» goes to the patient after booking), and the deposit as the clinic's policy says:
 * «دریافت اکنون» (cash or card reader, for whoever records payments), «لینک پرداخت» (when the clinic takes payments
 * online) or «بدون بیعانه» (not when the policy requires one). Loaded only when the chosen visit is a consultation.
 */
import { ChoiceCards, Field } from '@/Components/ui';
import { AlertTriangle, Wallet } from '@/lib/icons';
import { money } from '@/lib/format';

/** What the server says about a consultation visit (http/controllers/consultations.ts `quote`). */
export interface ConsultQuote {
    consultation: boolean;
    fee: number;
    missing: string[];
    documents_mode: 'off' | 'warn' | 'block';
    deposit: { mode: 'off' | 'optional' | 'required'; amount: number; link: boolean; now: boolean };
}
export type DepositChoice = 'now' | 'link' | 'none';


export default function ConsultBox({ quote, choice, method, error, onChoice, onMethod }: {
    quote: ConsultQuote;
    choice: DepositChoice | null;
    method: 'cash' | 'pos';
    error?: string;
    onChoice: (c: DepositChoice) => void;
    onMethod: (m: 'cash' | 'pos') => void;
}) {
    const d = quote.deposit;
    const options = [
        ...(d.now ? [{ value: 'now' as const, label: 'دریافت اکنون' }] : []),
        ...(d.link ? [{ value: 'link' as const, label: 'لینک پرداخت' }] : []),
        ...(d.mode === 'optional' ? [{ value: 'none' as const, label: 'بدون بیعانه' }] : []),
    ];
    return (
        <div className="grid gap-2 rounded-xl border border-line px-3 py-2 text-[13px]">
            <p className="flex items-center gap-2"><Wallet size={16} className="shrink-0 text-muted" />هزینهٔ مشاوره: <b>{quote.fee ? money(quote.fee) : 'رایگان'}</b><span className="text-muted">؛ پس از انجام ویزیت در حساب بیمار ثبت می‌شود.</span></p>
            {quote.missing.length > 0 && (
                <p className={`flex items-center gap-2 ${quote.documents_mode === 'block' ? 'text-bad' : 'text-warn'}`}>
                    <AlertTriangle size={16} className="shrink-0" />
                    {quote.missing.join(' و ')} هنوز نیامده؛ {quote.documents_mode === 'block' ? 'ثبت نوبت فقط با ذکر دلیل.' : 'پس از ثبت از بیمار خواسته می‌شود.'}
                </p>
            )}
            {d.mode !== 'off' && (
                <Field label={`بیعانه: ${money(d.amount)}`} error={error}>
                    {options.length ? <ChoiceCards size="sm" columns={3} value={choice} onChange={onChoice} options={options} /> : <p className="text-bad">این مطب راهی برای گرفتن بیعانه ندارد؛ با مدیر مطب تماس بگیرید.</p>}
                    {choice === 'now' && (
                        <div className="mt-2"><ChoiceCards size="sm" columns={2} value={method} onChange={onMethod} options={[{ value: 'cash', label: 'نقدی' }, { value: 'pos', label: 'کارت‌خوان' }]} /></div>
                    )}
                </Field>
            )}
        </div>
    );
}
