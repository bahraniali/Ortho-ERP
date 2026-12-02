/**
 * The fields every «ثبت دریافت» form shares (decisions/0074): how the money came (cash, card reader,
 * card transfer, and where the form allows it a cheque, decisions/0327), what proves it (a transfer's
 * tracking code, a reader's reference and terminal, a cheque's Sayad number, bank and due date), and the
 * confirmation the server asks for when that code was seen before. Each opened form carries its own
 * `request_key`, so a second click finds the payment already recorded.
 */
import JalaliDateInput from '@/Components/JalaliDateInput';
import { ChoiceCards, Field, Toggle } from '@/Components/ui';
import { toLatinDigits } from '@/lib/format';
import { todayIso } from '@/lib/jalali';
import { BANK_SUGGESTIONS } from '../../../shared/cheques';

export type ReceiveData = {
    amount: number;
    method: 'cash' | 'pos' | 'card' | 'cheque';
    tracking_code: string;
    card_last4: string;
    reference: string;
    terminal: string;
    note: string;
    confirm_duplicate: boolean;
    request_key: string;
    sayad_id: string;
    serial: string;
    bank: string;
    branch: string;
    drawer: string;
    due_on: string;
    sayad_registered: boolean;
};

/** A fresh form's data, with a new request key. */
export function newReceipt(amount = 0): ReceiveData {
    return { amount, method: 'cash', tracking_code: '', card_last4: '', reference: '', terminal: '', note: '', confirm_duplicate: false, request_key: crypto.randomUUID(), sayad_id: '', serial: '', bank: '', branch: '', drawer: '', due_on: todayIso(), sayad_registered: false };
}

const METHODS = [
    { value: 'cash' as const, label: 'نقدی' },
    { value: 'pos' as const, label: 'کارت‌خوان' },
    { value: 'card' as const, label: 'کارت‌به‌کارت' },
];
const CHEQUE = { value: 'cheque' as const, label: 'چک' };

/**
 * `cheque`: offer «چک» too. Only where a cheque may pay (an installment, a plan or the account); a visit's fee and an
 * advance are money only (decisions/0327).
 */
export default function ReceiveFields({ data, setData, errors, cheque = false }: { data: ReceiveData; setData: <K extends keyof ReceiveData>(key: K, value: ReceiveData[K]) => void; errors: Partial<Record<keyof ReceiveData, string>>; cheque?: boolean }) {
    const digits = (key: 'tracking_code' | 'card_last4' | 'reference' | 'terminal' | 'sayad_id') => (e: React.ChangeEvent<HTMLInputElement>) => setData(key, toLatinDigits(e.target.value).replace(/[^\d]/g, ''));
    const duplicate = !!(errors.tracking_code || errors.reference) && (data.tracking_code || data.reference);
    const methods = cheque ? [...METHODS, CHEQUE] : METHODS;
    return (
        <>
            <Field label="روش" error={errors.method}><ChoiceCards size="sm" columns={methods.length as 3 | 4} value={data.method} onChange={(v) => setData('method', v)} options={methods} /></Field>
            {data.method === 'card' && (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="کد پیگیری واریز" error={errors.tracking_code}><input className="input ltr" inputMode="numeric" value={data.tracking_code} onChange={digits('tracking_code')} /></Field>
                    <Field label="چهار رقم آخر کارت (اختیاری)" error={errors.card_last4}><input className="input ltr" inputMode="numeric" maxLength={4} value={data.card_last4} onChange={digits('card_last4')} /></Field>
                </div>
            )}
            {data.method === 'pos' && (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="شمارهٔ مرجع رسید کارت‌خوان (اختیاری)" error={errors.reference}><input className="input ltr" inputMode="numeric" value={data.reference} onChange={digits('reference')} /></Field>
                    <Field label="شمارهٔ پایانه (اختیاری)" error={errors.terminal}><input className="input ltr" inputMode="numeric" value={data.terminal} onChange={digits('terminal')} /></Field>
                </div>
            )}
            {data.method === 'cheque' && <ChequeFields data={data} setData={setData} errors={errors} digits={digits} />}
            {duplicate && <Toggle checked={data.confirm_duplicate} onChange={(v) => setData('confirm_duplicate', v)} label="کد تکراری است، باز هم ثبت شود" />}
        </>
    );
}

/** A received cheque: what identifies it (Sayad number, bank, serial), whose it is and when it is due. */
function ChequeFields({ data, setData, errors, digits }: { data: ReceiveData; setData: <K extends keyof ReceiveData>(key: K, value: ReceiveData[K]) => void; errors: Partial<Record<keyof ReceiveData, string>>; digits: (key: 'sayad_id') => (e: React.ChangeEvent<HTMLInputElement>) => void }) {
    return (
        <div className="grid gap-4 sm:grid-cols-2">
            <Field label="شمارهٔ صیادی (۱۶ رقم)" error={errors.sayad_id}><input className="input ltr" inputMode="numeric" maxLength={16} value={data.sayad_id} onChange={digits('sayad_id')} /></Field>
            <Field label="تاریخ سررسید" error={errors.due_on}><JalaliDateInput value={data.due_on} maxYear={1410} onChange={(v) => setData('due_on', v)} /></Field>
            <Field label="بانک" error={errors.bank}>
                <input className="input" list="cheque-banks" value={data.bank} onChange={(e) => setData('bank', e.target.value)} />
                <datalist id="cheque-banks">{BANK_SUGGESTIONS.map((b) => <option key={b} value={b} />)}</datalist>
            </Field>
            <Field label="صاحب حساب (اختیاری)" error={errors.drawer}><input className="input" value={data.drawer} onChange={(e) => setData('drawer', e.target.value)} /></Field>
            <Field label="شمارهٔ سریال (اختیاری)" error={errors.serial}><input className="input ltr" value={data.serial} onChange={(e) => setData('serial', toLatinDigits(e.target.value))} /></Field>
            <Field label="شعبه (اختیاری)" error={errors.branch}><input className="input" value={data.branch} onChange={(e) => setData('branch', e.target.value)} /></Field>
            <div className="sm:col-span-2"><Toggle checked={data.sayad_registered} onChange={(v) => setData('sayad_registered', v)} label="چک در سامانهٔ صیاد به نام مطب ثبت شد" /></div>
        </div>
    );
}
