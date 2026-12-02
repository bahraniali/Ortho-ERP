/**
 * «صندوق و حسابداری» (phase 4.7, decisions/0079): the day's money by method as the system recorded
 * it, closing the till once with the cash counted, and, for finance, the patient ledger as a voucher
 * file for Sepidar or Hesabfa with the clinic's own account codes.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import MoneyInput from '@/Components/MoneyInput';
import { Card, ChoiceCards, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faDayShort, money, moneyUnitLabel, toPersianDigits } from '@/lib/format';
import { Check, Download, Lock } from '@/lib/icons';

interface Till {
    day: string;
    today: string;
    methods: Array<{ method: string; label: string; amount: number }>;
    count: number;
    refunds: number;
    expected_cash: number;
    cheques_taken: { count: number; amount: number };
    closure: { counted_cash: number; expected_cash: number; difference: number; note: string | null; created_at: string; closed_by: string } | null;
    after_close: number;
}
interface Closing { day: string; expected_cash: number; counted_cash: number; difference: number; note: string | null }
interface Accounting { codes: Record<string, string>; accounts: Record<string, string>; formats: Record<string, string> }

export default function TillPage({ till, history, accounting }: { till: Till; history: Closing[]; accounting: Accounting | null }) {
    const close = useForm({ day: till.day, counted_cash: till.expected_cash, note: '' });
    const difference = close.data.counted_cash - till.expected_cash;
    const pick = (day: string) => router.get(route('till.show'), { day }, { preserveScroll: true, preserveState: false });
    return (
        <AppLayout title="صندوق و حسابداری">
            <PageHeader title="صندوق و حسابداری" subtitle="جمع دریافت‌های روز به تفکیک روش، بستن صندوق با مبلغ شمرده‌شده، و خروجی دفتر بیماران برای سپیدار یا حسابفا" />
            <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
                <Card title={`صندوق ${faDayShort(till.day)}`} actions={<div className="w-full sm:w-60"><JalaliDateInput value={till.day} onChange={(v) => v && pick(v)} maxYear={1410} /></div>}>
                    <div className="grid gap-4">
                        <ul className="divide-y divide-line text-[14px]">
                            {till.methods.map((m) => <li key={m.method} className="flex justify-between py-2"><span>{m.label}</span><span>{money(m.amount)}</span></li>)}
                            {till.refunds > 0 && <li className="flex justify-between py-2 text-bad"><span>بازگشت وجه به بیمار</span><span>−{money(till.refunds)}</span></li>}
                            <li className="flex justify-between py-2 font-medium"><span>نقد مورد انتظار در صندوق</span><span>{money(till.expected_cash)}</span></li>
                        </ul>
                        {till.cheques_taken.count > 0 && (
                            <p className="rounded-xl bg-canvas p-3 text-[13px] text-muted">
                                {toPersianDigits(String(till.cheques_taken.count))} چک به مبلغ {money(till.cheques_taken.amount)} امروز دریافت شد؛ تا وصول نشده جزو نقد صندوق نیست. <Link href={route('cheques.index')} className="text-brand-700">چک‌ها</Link>
                            </p>
                        )}
                        {till.closure ? (
                            <div className="grid gap-1 rounded-xl border border-line p-3 text-[13px]">
                                <p className="flex items-center gap-2 font-medium"><Lock size={16} />بسته شد · {till.closure.closed_by} · {faDateTime(till.closure.created_at)}</p>
                                <p>شمرده‌شده {money(till.closure.counted_cash)} · مورد انتظار {money(till.closure.expected_cash)}{till.closure.difference !== 0 && <span className="text-bad"> · اختلاف {money(till.closure.difference)}</span>}</p>
                                {till.closure.note && <p className="text-muted">{till.closure.note}</p>}
                                {till.after_close > 0 && <p className="text-warn">پس از بستن {money(till.after_close)} دیگر برای این روز ثبت شده است.</p>}
                            </div>
                        ) : till.day <= till.today && (
                            <div className="grid gap-3">
                                <Field label={`نقد شمرده‌شده (${moneyUnitLabel()})`} error={close.errors.counted_cash ?? close.errors.day}><MoneyInput value={close.data.counted_cash} onChange={(v) => close.setData('counted_cash', v)} /></Field>
                                {difference !== 0 && <Field label={`دلیل اختلاف ${money(difference)}`} error={close.errors.note}><input className="input" value={close.data.note} onChange={(e) => close.setData('note', e.target.value)} /></Field>}
                                <div className="flex justify-end"><button type="button" className="btn-primary" disabled={close.processing} onClick={() => close.post(route('till.close'), { preserveScroll: true })}><Check size={16} />بستن صندوق</button></div>
                            </div>
                        )}
                    </div>
                </Card>
                <Card title="بستن‌های اخیر" padded={false}>
                    {history.length ? (
                        <ul className="divide-y divide-line text-[13px]">
                            {history.map((h) => (
                                <li key={h.day} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                                    <button type="button" className="text-brand-700" onClick={() => pick(h.day)}>{faDayShort(h.day)}</button>
                                    <span>{money(h.counted_cash)}{h.difference !== 0 && <span className="text-bad"> (اختلاف {money(h.difference)})</span>}</span>
                                </li>
                            ))}
                        </ul>
                    ) : <p className="px-5 py-6 text-center text-[13px] text-muted">هنوز صندوقی بسته نشده است.</p>}
                </Card>
                {accounting && <AccountingExport accounting={accounting} today={till.today} />}
            </div>
        </AppLayout>
    );
}

function AccountingExport({ accounting, today }: { accounting: Accounting; today: string }) {
    const codes = useForm(accounting.codes);
    const [format, setFormat] = useState(Object.keys(accounting.formats)[0]);
    const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
    const [to, setTo] = useState(today);
    const href = `${route('payments.export')}?${new URLSearchParams({ format, from, to })}`;
    return (
        <Card title="خروجی برای حسابدار" className="lg:col-span-2">
            <div className="grid gap-5 lg:grid-cols-2">
                <div className="grid gap-3">
                    <p className="text-[13px] text-muted">دفتر بیماران در بازه، سند به سند (هر روز یک سند)؛ هر ردیف یک بدهکار و یک بستانکار هم‌مبلغ دارد. مبلغ‌ها ریال است.</p>
                    <Field label="نرم‌افزار"><ChoiceCards size="sm" columns={2} value={format} onChange={setFormat} options={Object.entries(accounting.formats).map(([value, label]) => ({ value, label }))} /></Field>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="از"><JalaliDateInput value={from} onChange={(v) => v && setFrom(v)} maxYear={1410} /></Field>
                        <Field label="تا"><JalaliDateInput value={to} onChange={(v) => v && setTo(v)} maxYear={1410} /></Field>
                    </div>
                    <div className="flex justify-end"><a className="btn-primary" href={href}><Download size={16} />دریافت فایل</a></div>
                </div>
                <div className="grid gap-3">
                    <p className="text-[13px] text-muted">کد هر حساب در دفتر حساب‌های مطب. تا وارد نشود، نام حساب جای کد در فایل می‌آید.</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {Object.entries(accounting.accounts).map(([key, label]) => (
                            <Field key={key} label={label} error={codes.errors[key]}><input className="input ltr" inputMode="numeric" value={codes.data[key] ?? ''} onChange={(e) => codes.setData(key, e.target.value)} /></Field>
                        ))}
                    </div>
                    <div className="flex justify-end"><button type="button" className="btn-secondary" disabled={codes.processing} onClick={() => codes.put(route('payments.accounting_codes'), { preserveScroll: true })}>ذخیرهٔ کدها</button></div>
                </div>
            </div>
        </Card>
    );
}
