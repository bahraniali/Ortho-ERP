/**
 * «اقساط» on the patient page (decisions/0024): the patient's installment plans, money taken for each
 * installment, a new plan and cancelling one. Amounts travel in rials and are typed and shown in tomans.
 * A plan's rest is split by count, an amount each or a percent each, and one sum can pay several
 * installments or all of them, oldest first (phase 4.5, decisions/0077).
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import MoneyInput from '@/Components/MoneyInput';
import PlanTerms, { type Split } from '@/Components/PlanTerms';
import ReceiveFields, { newReceipt } from '@/Components/ReceiveFields';
import { Badge, Card, ChoiceCards, Field, Modal } from '@/Components/ui';
import { faDayShort, faNum, money, moneyUnitLabel } from '@/lib/format';
import { todayIso } from '@/lib/jalali';
import { Cash, Plus, XCircle } from '@/lib/icons';

type InstallmentState = 'paid' | 'held' | 'partial' | 'overdue' | 'due' | 'upcoming';
/** `held`: a received cheque covering it, waiting to clear (decisions/0327); counted in `remaining` already. */
export type Installment = { id: number; seq: number; due_on: string; amount: number; paid: number; submitted: number; held: number; remaining: number; state: InstallmentState };
export type PaymentPlan = {
    id: number;
    title: string;
    total: number;
    status: 'active' | 'awaiting_contract' | 'completed' | 'cancelled';
    status_label: string;
    cancel_reason: string | null;
    treatment: string | null;
    paid: number;
    remaining: number;
    overdue: number;
    installments: Installment[];
};

const STATE_LABELS: Record<InstallmentState, [string, 'ok' | 'warn' | 'bad' | 'brand' | 'gray']> = {
    paid: ['پرداخت‌شده', 'ok'],
    held: ['چک در انتظار وصول', 'brand'],
    partial: ['بخشی پرداخت‌شده', 'warn'],
    overdue: ['معوق', 'bad'],
    due: ['سررسید امروز', 'brand'],
    upcoming: ['آینده', 'gray'],
};

export default function PaymentPlans({ patientId, plans, treatments }: { patientId: number; plans: PaymentPlan[]; treatments: Array<{ id: number; service: string; status: string }> }) {
    const [creating, setCreating] = useState(false);
    const [paying, setPaying] = useState<Installment | null>(null);
    const [payingPlan, setPayingPlan] = useState<PaymentPlan | null>(null);
    const [chosen, setChosen] = useState<number[]>([]);
    const [cancelling, setCancelling] = useState<PaymentPlan | null>(null);
    const plan = useForm({ title: '', treatment_id: null as number | null, total: 0, down_payment: 0, down_percent: null as number | null, split: 'count' as Split, count: 10, installment_amount: 0, percent: 10, first_due_on: todayIso(), every_months: 1 });
    const pay = useForm(newReceipt());
    const several = useForm({ ...newReceipt(), installment_ids: [] as number[] });
    const cancel = useForm({ reason: '' });
    const active = treatments.filter((t) => t.status === 'active');
    const startPay = (i: Installment) => { pay.setData(newReceipt(i.remaining)); pay.clearErrors(); setPaying(i); };
    const open = (p: PaymentPlan) => p.installments.filter((i) => i.remaining > 0);
    const leftOn = (p: PaymentPlan, ids: number[]) => open(p).filter((i) => !ids.length || ids.includes(i.id)).reduce((n, i) => n + i.remaining, 0);
    const startSeveral = (p: PaymentPlan, ids: number[] = []) => {
        setChosen(ids);
        several.setData({ ...newReceipt(leftOn(p, ids)), installment_ids: ids });
        several.clearErrors();
        setPayingPlan(p);
    };
    const toggle = (id: number) => {
        if (!payingPlan) return;
        const ids = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id];
        setChosen(ids);
        several.setData({ ...several.data, installment_ids: ids, amount: leftOn(payingPlan, ids) });
    };
    return (
        <Card title="اقساط" actions={<button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => setCreating(true)}><Plus size={16} />برنامهٔ تازه</button>} padded={false}>
            {plans.length ? (
                <ul className="divide-y divide-line">
                    {plans.map((p) => (
                        <li key={p.id} className="px-4 py-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="font-medium">{p.title}{p.treatment ? <span className="text-[12px] text-muted"> · {p.treatment}</span> : null}</p>
                                <Badge tone={p.status === 'active' ? (p.overdue ? 'bad' : 'brand') : p.status === 'completed' ? 'ok' : p.status === 'awaiting_contract' ? 'warn' : 'gray'}>{p.status_label}</Badge>
                            </div>
                            <p className="text-[12px] text-muted">کل {money(p.total)} · پرداخت‌شده {money(p.paid)} · مانده {money(p.remaining)}{p.overdue ? <span className="text-bad"> · معوق {money(p.overdue)}</span> : null}</p>
                            {p.cancel_reason && <p className="text-[12px] text-muted">دلیل لغو: {p.cancel_reason}</p>}
                            <ol className="mt-2 grid gap-1">
                                {p.installments.map((i) => (
                                    <li key={i.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                                        <span className="w-6 text-faint">{faNum(i.seq)}</span>
                                        <span className="w-20">{faDayShort(i.due_on)}</span>
                                        <span className="flex-1">{money(i.amount)}{i.paid > 0 && i.paid < i.amount ? <span className="text-muted"> (مانده {money(i.remaining)})</span> : null}{i.submitted > 0 ? <span className="text-muted"> · رسید در انتظار بررسی</span> : null}</span>
                                        <Badge tone={STATE_LABELS[i.state][1]}>{STATE_LABELS[i.state][0]}</Badge>
                                        {p.status === 'active' && i.remaining > 0 && <button type="button" className="btn-ghost min-h-8 px-2 text-[12px]" onClick={() => startPay(i)}><Cash size={14} />ثبت پرداخت</button>}
                                    </li>
                                ))}
                            </ol>
                            {p.status === 'active' && open(p).length > 1 && <button type="button" className="btn-ghost mt-2 min-h-8 px-2 text-[12px]" onClick={() => startSeveral(p)}><Cash size={14} />پرداخت چند قسط یا همه</button>}
                            {p.status === 'active' && <button type="button" className="btn-ghost mt-2 min-h-8 px-2 text-[12px] text-bad" onClick={() => { cancel.reset(); setCancelling(p); }}><XCircle size={14} />لغو برنامه</button>}
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="px-5 py-6 text-center text-[13px] text-muted">برنامهٔ اقساطی ثبت نشده است.</p>
            )}
            <Modal open={creating} onClose={() => setCreating(false)} title="برنامهٔ اقساط تازه">
                <div className="grid gap-4">
                    <Field label="عنوان" error={plan.errors.title}><input className="input" value={plan.data.title} onChange={(e) => plan.setData('title', e.target.value)} placeholder="مثلاً ارتودنسی ثابت دو فک" /></Field>
                    {active.length > 0 && <Field label="برای درمان" error={plan.errors.treatment_id}><ChoiceCards size="sm" columns={2} allowEmpty value={plan.data.treatment_id} onChange={(v) => plan.setData('treatment_id', v)} options={active.map((t) => ({ value: t.id, label: t.service }))} /></Field>}
                    <Field label={`مبلغ کل (${moneyUnitLabel()})`} error={plan.errors.total}><MoneyInput value={plan.data.total} onChange={(v) => plan.setData('total', v)} /></Field>
                    <PlanTerms total={plan.data.total} value={plan.data} onChange={(v) => plan.setData({ ...plan.data, ...v })} errors={plan.errors} />
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setCreating(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={plan.processing || !plan.data.title.trim() || !plan.data.total} onClick={() => plan.post(route('plans.store', patientId), { preserveScroll: true, onSuccess: () => { plan.reset(); setCreating(false); } })}>ثبت</button>
                    </div>
                </div>
            </Modal>
            <Modal open={!!paying} onClose={() => setPaying(null)} title={paying ? `پرداخت قسط ${faNum(paying.seq)}` : ''}>
                <div className="grid gap-4">
                    <Field label={`مبلغ (${moneyUnitLabel()})`} error={pay.errors.amount} hint={paying ? `مانده این قسط ${money(paying.remaining)}` : undefined}><MoneyInput value={pay.data.amount} onChange={(v) => pay.setData('amount', v)} /></Field>
                    <ReceiveFields data={pay.data} setData={pay.setData} errors={pay.errors} cheque />
                    <Field label="یادداشت" error={pay.errors.note}><input className="input" value={pay.data.note} onChange={(e) => pay.setData('note', e.target.value)} /></Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setPaying(null)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={pay.processing || !pay.data.amount} onClick={() => paying && pay.post(route('installments.pay', paying.id), { preserveScroll: true, onSuccess: () => setPaying(null) })}>ثبت پرداخت</button>
                    </div>
                </div>
            </Modal>
            <Modal open={!!payingPlan} onClose={() => setPayingPlan(null)} title={payingPlan ? `پرداخت اقساط ${payingPlan.title}` : ''}>
                {payingPlan && (
                    <div className="grid gap-4">
                        <Field label="قسط‌ها" hint="هیچ‌کدام انتخاب نشود یعنی همه. مبلغ از قدیمی‌ترین قسط پر می‌شود." error={several.errors.installment_ids}>
                            <ul className="grid gap-1">
                                {open(payingPlan).map((i) => (
                                    <li key={i.id}>
                                        <label className="flex items-center gap-2 text-[13px]">
                                            <input type="checkbox" checked={chosen.includes(i.id)} onChange={() => toggle(i.id)} />
                                            <span>قسط {faNum(i.seq)} · {faDayShort(i.due_on)} · مانده {money(i.remaining)}</span>
                                        </label>
                                    </li>
                                ))}
                            </ul>
                        </Field>
                        <Field label={`مبلغ (${moneyUnitLabel()})`} error={several.errors.amount} hint={`مانده ${chosen.length ? 'قسط‌های انتخاب‌شده' : 'همهٔ اقساط'} ${money(leftOn(payingPlan, chosen))}`}><MoneyInput value={several.data.amount} onChange={(v) => several.setData('amount', v)} /></Field>
                        <ReceiveFields data={several.data} setData={several.setData} errors={several.errors} cheque />
                        <Field label="یادداشت" error={several.errors.note}><input className="input" value={several.data.note} onChange={(e) => several.setData('note', e.target.value)} /></Field>
                        <div className="flex justify-end gap-2">
                            <button type="button" className="btn-secondary" onClick={() => setPayingPlan(null)}>انصراف</button>
                            <button type="button" className="btn-primary" disabled={several.processing || !several.data.amount} onClick={() => several.post(route('plans.pay', payingPlan.id), { preserveScroll: true, onSuccess: () => setPayingPlan(null) })}>ثبت پرداخت</button>
                        </div>
                    </div>
                )}
            </Modal>
            <Modal open={!!cancelling} onClose={() => setCancelling(null)} title="لغو برنامهٔ اقساط">
                <div className="grid gap-4">
                    <p className="text-[13px] text-muted">پرداخت‌های انجام‌شده سر جایشان می‌مانند؛ اقساط باقی‌مانده دیگر سررسید نمی‌شوند.</p>
                    <Field label="دلیل" error={cancel.errors.reason}><input className="input" autoFocus value={cancel.data.reason} onChange={(e) => cancel.setData('reason', e.target.value)} /></Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setCancelling(null)}>انصراف</button>
                        <button type="button" className="btn-danger" disabled={cancel.processing || !cancel.data.reason.trim()} onClick={() => cancelling && cancel.post(route('plans.cancel', cancelling.id), { preserveScroll: true, onSuccess: () => setCancelling(null) })}>لغو برنامه</button>
                    </div>
                </div>
            </Modal>
        </Card>
    );
}
