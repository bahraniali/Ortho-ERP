/**
 * «دفتر بیمار» on the patient page (decisions/0073): what the patient owes now and every row that
 * made it so, newest first. Finance (`payments.adjust`) writes a charge, discount, forgiveness, refund
 * or penalty with a reason, and undoes a mistaken row with a reversal; nothing is ever edited or
 * deleted. «ارسال لینک پرداخت» sends the patient a link for the balance (PayLinks.tsx, decisions/0351). Amounts
 * travel in rials and are typed and shown in tomans.
 */
import { Link, useForm } from '@inertiajs/react';
import { useState } from 'react';
import AdvanceModal from '@/Components/AdvanceModal';
import ExtraCharges, { type ExtraCharge } from '@/Components/ExtraCharges';
import MoneyInput from '@/Components/MoneyInput';
import { PayLinkButton, PayLinkList, type PayLinksPanel } from '@/Components/PayLinks';
import ReceiveModal, { type ReceiveTargets } from '@/Components/ReceiveModal';
import { Badge, Card, ChoiceCards, Field, Modal } from '@/Components/ui';
import { faDate, money, moneyUnitLabel, toPersianDigits } from '@/lib/format';
import { Cash, Plus, Receipt, Undo } from '@/lib/icons';

export type LedgerRow = {
    id: number;
    kind: string;
    kind_label: string;
    /** The charge's (or its correction's) invoice number, from 2026-11-08 on (decisions/0262). */
    invoice_no: number | null;
    amount: number;
    effect: number;
    note: string | null;
    occurred_at: string;
    treatment: string | null;
    by: string | null;
    balance_after: number;
    reversed: boolean;
    reversible: boolean;
    /** A treatment's advance (decisions/0172): the row links to its receipt. */
    advance?: boolean;
    payment_id?: number | null;
};
/** `receive`: null without the full clinic; else what «ثبت دریافت» can pay towards. */
export type Ledger = { balance: number; rows: LedgerRow[]; extras: ExtraCharge[]; can_adjust: boolean; receive: ReceiveTargets | null; pos_devices?: Array<{ id: number; name: string }>; advance_services?: Array<{ id: number; name: string }>; pay_links?: PayLinksPanel | null };

const MANUAL_KINDS = [
    { value: 'charge', label: 'هزینه' },
    { value: 'discount', label: 'تخفیف' },
    { value: 'forgiveness', label: 'بخشودگی' },
    { value: 'refund', label: 'بازگشت وجه' },
    { value: 'penalty', label: 'جریمه' },
];

/** Positive: the patient owes; negative: the clinic owes the patient (a credit). */
export function balanceLabel(balance: number): { text: string; tone: 'bad' | 'ok' | 'gray' } {
    if (balance > 0) return { text: `بدهکار ${money(balance)}`, tone: 'bad' };
    if (balance < 0) return { text: `بستانکار ${money(-balance)}`, tone: 'ok' };
    return { text: 'تسویه', tone: 'gray' };
}

export default function PatientLedger({ patientId, ledger, treatments }: { patientId: number; ledger: Ledger; treatments: Array<{ id: number; service: string; status: string }> }) {
    const [adding, setAdding] = useState(false);
    const [reversing, setReversing] = useState<LedgerRow | null>(null);
    // A new request key each time the form opens, so a second click on «ثبت» writes one row (decisions/0261).
    const entry = useForm({ kind: 'discount', amount: 0, note: '', treatment_id: null as number | null, request_key: '' });
    const reverse = useForm({ reason: '' });
    const balance = balanceLabel(ledger.balance);
    const [receiving, setReceiving] = useState(false);
    const [advancing, setAdvancing] = useState(false);
    return (
        <Card
            title={<span className="flex items-center gap-2">دفتر بیمار <Badge tone={balance.tone}>{balance.text}</Badge></span>}
            actions={
                <span className="flex flex-wrap justify-end gap-1">
                    {ledger.receive && <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => setReceiving(true)}><Cash size={16} />ثبت دریافت</button>}
                    {ledger.pay_links && <PayLinkButton patientId={patientId} balance={ledger.balance} panel={ledger.pay_links} />}
                    {ledger.receive && ledger.advance_services && <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => setAdvancing(true)}><Receipt size={16} />پیش‌دریافت درمان</button>}
                    {ledger.can_adjust && <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => { entry.reset(); entry.clearErrors(); entry.setData('request_key', crypto.randomUUID()); setAdding(true); }}><Plus size={16} />ردیف دستی</button>}
                </span>
            }
            padded={false}
        >
            <ExtraCharges charges={ledger.extras} />
            {ledger.pay_links && <PayLinkList links={ledger.pay_links.links} />}
            {ledger.rows.length ? (
                <ul className="divide-y divide-line">
                    {ledger.rows.map((r) => (
                        <li key={r.id} className={`flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px] ${r.reversed ? 'opacity-60' : ''}`}>
                            <span className="min-w-0 flex-1">
                                <span className="font-medium">{r.kind_label}</span>
                                {r.invoice_no ? <span className="text-muted"> · صورت‌حساب {toPersianDigits(String(r.invoice_no))}</span> : null}
                                {r.note ? <span className="text-muted"> · {r.note}</span> : null}
                                {r.advance && r.payment_id ? <Link href={route('advances.receipt', r.payment_id)} className="text-brand-700 hover:underline"> · رسید</Link> : null}
                                <span className="block text-[12px] text-faint">{faDate(r.occurred_at)}{r.treatment ? ` · ${r.treatment}` : ''}{r.by ? ` · ${r.by}` : ''}{r.reversed ? ' · برگشت خورده' : ''}</span>
                            </span>
                            <span className="text-left">
                                <span className={r.effect > 0 ? 'text-bad' : 'text-ok'}>{r.effect > 0 ? '+' : '−'}{money(Math.abs(r.effect))}</span>
                                <span className="block text-[11px] text-faint">مانده {money(r.balance_after)}</span>
                            </span>
                            {ledger.can_adjust && r.reversible && <button type="button" className="btn-ghost min-h-8 px-2 text-[12px]" aria-label="برگرداندن این ردیف" onClick={() => { reverse.reset(); reverse.clearErrors(); setReversing(r); }}><Undo size={14} /></button>}
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="px-5 py-6 text-center text-[13px] text-muted">هنوز ردیفی در دفتر این بیمار نیست.</p>
            )}
            {ledger.receive && receiving && <ReceiveModal url={route('patients.receive', patientId)} balance={ledger.balance} targets={ledger.receive} onClose={() => setReceiving(false)} pos={ledger.pos_devices?.length ? { patientId, devices: ledger.pos_devices } : undefined} />}
            {advancing && ledger.advance_services && <AdvanceModal patientId={patientId} services={ledger.advance_services} onClose={() => setAdvancing(false)} />}
            <Modal open={adding} onClose={() => setAdding(false)} title="ردیف دستی در دفتر بیمار">
                <div className="grid gap-4">
                    <Field label="نوع" error={entry.errors.kind}><ChoiceCards size="sm" columns={3} value={entry.data.kind} onChange={(v) => entry.setData('kind', v)} options={MANUAL_KINDS} /></Field>
                    <Field label={`مبلغ (${moneyUnitLabel()})`} error={entry.errors.amount}><MoneyInput value={entry.data.amount} onChange={(v) => entry.setData('amount', v)} /></Field>
                    {treatments.length > 0 && <Field label="برای درمان" error={entry.errors.treatment_id}><ChoiceCards size="sm" columns={2} allowEmpty value={entry.data.treatment_id} onChange={(v) => entry.setData('treatment_id', v)} options={treatments.map((t) => ({ value: t.id, label: t.service }))} /></Field>}
                    <Field label="دلیل" error={entry.errors.note}><input className="input" value={entry.data.note} onChange={(e) => entry.setData('note', e.target.value)} placeholder="مثلاً تخفیف خانوادگی" /></Field>
                    <p className="text-[12px] text-muted">ردیف‌ها هرگز ویرایش یا پاک نمی‌شوند؛ اشتباه را با «برگرداندن این ردیف» جبران کنید.</p>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setAdding(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={entry.processing || !entry.data.amount || !entry.data.note.trim()} onClick={() => entry.post(route('ledger.store', patientId), { preserveScroll: true, onSuccess: () => setAdding(false) })}>ثبت</button>
                    </div>
                </div>
            </Modal>
            <Modal open={!!reversing} onClose={() => setReversing(null)} title="برگرداندن این ردیف">
                <div className="grid gap-4">
                    {reversing && <p className="text-[13px] text-muted">«{reversing.kind_label} {money(reversing.amount)}» با یک ردیف برگشتی خنثی می‌شود و خودش در دفتر می‌ماند.</p>}
                    <Field label="دلیل" error={reverse.errors.reason}><input className="input" autoFocus value={reverse.data.reason} onChange={(e) => reverse.setData('reason', e.target.value)} /></Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setReversing(null)}>انصراف</button>
                        <button type="button" className="btn-danger" disabled={reverse.processing || !reverse.data.reason.trim()} onClick={() => reversing && reverse.post(route('ledger.reverse', reversing.id), { preserveScroll: true, onSuccess: () => setReversing(null) })}>برگرداندن این ردیف</button>
                    </div>
                </div>
            </Modal>
        </Card>
    );
}

