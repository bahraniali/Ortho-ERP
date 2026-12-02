/**
 * A doctor's settlement statement (decisions/0339): the period's work and share as settled, the contract's fixed pay
 * and the guaranteed minimum's top-up, the tax withheld, the advances and charges taken off, the net, and the payments
 * made, printed for the doctor's signature. Finance records payments here, whole or in parts; the doctor reads their
 * own. Every figure comes from the server.
 */
import { Link, useForm } from '@inertiajs/react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, Field, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faDayShort, faNum, money } from '@/lib/format';
import { ArrowRight, Printer, Wallet } from '@/lib/icons';

interface Statement {
    id: number; name: string; clinic: string; period_from: string; period_to: string; note: string | null; created_at: string; settled_by: string; rule_version: number | null;
    billed: number; collected: number; materials: number; lab_cost: number;
    share: number; fixed: number; top_up: number; tax_mode: 'doctor' | 'clinic' | null; tax: number; deductions: number; net: number; has_contract: boolean;
    repaid: Array<{ amount: number; label: string; given_on: string; note: string | null }>;
    payments: Array<{ id: number; amount: number; method: string; paid_on: string; note: string | null; by: string }>;
    paid: number; left: number;
}
interface Props { statement: Statement; manage: boolean; methods: Record<string, string>; tax_modes: Record<string, string> }

/** Today in the clinic's time zone. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date());

export default function SettlementStatement({ statement: s, manage, methods, tax_modes }: Props) {
    const form = useForm({ amount: s.left, method: 'bank', paid_on: today(), note: '' });
    const state = s.left <= 0 ? <Badge tone="ok">پرداخت‌شده</Badge> : s.paid > 0 ? <Badge tone="brand">بخشی پرداخت شده</Badge> : <Badge tone="gray">پرداخت‌نشده</Badge>;
    const gross = s.share + s.fixed + s.top_up;
    return (
        <AppLayout title={`تسویهٔ ${s.name}`}>
            <div className="print:hidden">
                <PageHeader
                    title={`صورت‌حساب تسویهٔ ${s.name}`}
                    subtitle={<span className="flex flex-wrap items-center gap-2">{faDayShort(s.period_from)} تا {faDayShort(s.period_to)} {state}</span>}
                    actions={<>
                        <Link href={route(manage ? 'earnings.index' : 'earnings.mine')} className="btn-ghost"><ArrowRight size={18} />بازگشت</Link>
                        <button type="button" className="btn-primary" onClick={() => window.print()}><Printer size={18} />چاپ</button>
                    </>}
                />
                {manage && s.left > 0 && (
                    <Card className="mb-4" title="ثبت پرداخت">
                        <div className="grid gap-3 text-[13px] sm:grid-cols-2">
                            <Field label="مبلغ" error={form.errors.amount}><MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} /></Field>
                            <Field label="روش" error={form.errors.method}><select className="input" value={form.data.method} onChange={(e) => form.setData('method', e.target.value)}>{Object.entries(methods).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                            <Field label="روز" error={form.errors.paid_on}><JalaliDateInput value={form.data.paid_on} onChange={(v) => form.setData('paid_on', v ?? '')} maxYear={1410} /></Field>
                            <Field label="یادداشت" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                        </div>
                        <div className="mt-3 flex justify-end"><button type="button" className="btn-primary" disabled={form.processing || !form.data.amount} onClick={() => form.post(route('earnings.settlements.pay', s.id), { preserveScroll: true, onSuccess: () => form.reset('note') })}><Wallet size={16} />ثبت پرداخت</button></div>
                    </Card>
                )}
            </div>
            <Card>
                <div className="mx-auto grid max-w-xl gap-4 py-2 text-[14px] print:py-8">
                    <div className="text-center">
                        <p className="text-lg font-bold">{s.clinic}</p>
                        <p className="text-[13px] text-muted">صورت‌حساب تسویهٔ {s.name} · {faDayShort(s.period_from)} تا {faDayShort(s.period_to)}</p>
                    </div>
                    <p className="text-center text-[13px] text-muted">صورت‌حساب بیماران {money(s.billed)} · دریافتی {money(s.collected)} · مواد {money(s.materials)}{s.lab_cost ? ` · لابراتوار ${money(s.lab_cost)}` : ''}</p>
                    <dl className="grid gap-1 text-[13px]">
                        <Row label={`سهم پزشک${s.rule_version ? ` (قانون نسخهٔ ${faNum(s.rule_version)})` : ''}`} amount={s.share} />
                        {s.fixed > 0 && <Row label="مبلغ ثابت قرارداد" amount={s.fixed} />}
                        {s.top_up > 0 && <Row label="تکمیل تا حداقل تضمینی" amount={s.top_up} />}
                        <Row label="جمع" amount={gross} strong />
                        {s.tax > 0 && <Row label="مالیات کسرشده" amount={-s.tax} />}
                        {s.repaid.map((r, i) => <Row key={i} label={`${r.label} ${faDayShort(r.given_on)}${r.note ? ` (${r.note})` : ''}`} amount={-r.amount} />)}
                    </dl>
                    <p className="flex justify-between rounded-xl border border-line bg-canvas px-4 py-3 font-bold"><span>خالص پرداختی</span><span>{money(s.net)}</span></p>
                    {s.has_contract && s.tax_mode === 'doctor' && <p className="text-[12px] text-muted">مالیات این مبلغ طبق قرارداد {tax_modes.doctor} است.</p>}
                    {s.payments.length > 0 && (
                        <div>
                            <p className="mb-1 font-medium">پرداخت‌ها</p>
                            <dl className="grid gap-1 text-[13px]">
                                {s.payments.map((p) => <Row key={p.id} label={`${faDayShort(p.paid_on)} · ${methods[p.method] ?? p.method}${p.note ? ` · ${p.note}` : ''}`} amount={p.amount} />)}
                                <Row label="مانده" amount={s.left} strong />
                            </dl>
                        </div>
                    )}
                    {s.note && <p className="text-[13px] text-muted">یادداشت: {s.note}</p>}
                    <p className="text-[12px] text-faint">ثبت تسویه: {s.settled_by} · {faDateTime(s.created_at)}</p>
                    <div className="grid grid-cols-2 gap-6 pt-8 text-center text-[13px] text-muted">
                        <p className="border-t border-line pt-2">امضای پزشک</p>
                        <p className="border-t border-line pt-2">امضای مطب</p>
                    </div>
                </div>
            </Card>
        </AppLayout>
    );
}

function Row({ label, amount, strong = false }: { label: string; amount: number; strong?: boolean }) {
    return <div className={`flex justify-between gap-2 ${strong ? 'border-t border-line pt-1 font-medium' : ''}`}><dt className={strong ? '' : 'text-muted'}>{label}</dt><dd>{money(amount)}</dd></div>;
}
