/**
 * «ثبت دریافت» (decisions/0074): money taken at the desk, for a visit, an installment or the patient's
 * account. Opened from «دفتر بیمار» and, for a waiting receipt, from «پرداخت‌ها» with what was read from
 * it (decisions/0075). The amount starts at what the chosen target still needs, or the debt. A cheque
 * (decisions/0327) pays an installment or the account, never a visit, so choosing it hides the visits.
 */
import { useForm } from '@inertiajs/react';
import { lazy, type ReactNode, Suspense, useEffect } from 'react';
import MoneyInput from '@/Components/MoneyInput';
import ReceiveFields, { newReceipt, type ReceiveData } from '@/Components/ReceiveFields';
import { ChoiceCards, Field, Modal } from '@/Components/ui';
import { money, moneyUnitLabel } from '@/lib/format';

// The card reader's dialog is used only where a bridge is set up, so it loads on first use (decisions/0116).
const PosSend = lazy(() => import('@/Components/rare/PosSend'));

type Target = { id: number; label: string; due: number };
export type ReceiveTargets = { visits: Target[]; installments: Target[] };

export default function ReceiveModal({ url, balance, targets, initial, intro, onClose, pos }: { url: string; balance: number; targets: ReceiveTargets; initial?: Partial<ReceiveData>; intro?: ReactNode; onClose: () => void; pos?: { patientId: number; devices: Array<{ id: number; name: string }> } }) {
    const form = useForm<ReceiveData & { target: string }>({ ...newReceipt(Math.max(balance, 0)), ...initial, target: '' });
    const dues = new Map<string, number>([...targets.visits.map((v) => [`appointment:${v.id}`, v.due] as const), ...targets.installments.map((i) => [`installment:${i.id}`, i.due] as const)]);
    const byCheque = form.data.method === 'cheque';
    const options = [
        { value: '', label: 'به حساب بیمار', hint: balance > 0 ? `بدهی ${money(balance)}` : undefined },
        ...(byCheque ? [] : targets.visits.map((v) => ({ value: `appointment:${v.id}`, label: v.label, hint: `مانده ${money(v.due)}` }))),
        ...targets.installments.map((i) => ({ value: `installment:${i.id}`, label: i.label, hint: `مانده ${money(i.due)}` })),
    ];
    // A receipt's amount was read from the slip: keep it when the target changes.
    const pick = (target: string) => form.setData((d) => ({ ...d, target, amount: initial?.amount ?? dues.get(target) ?? Math.max(balance, 0) }));
    // A visit chosen before switching to «چک» is no longer offered: the money goes to the account instead.
    useEffect(() => {
        if (byCheque && form.data.target.startsWith('appointment:')) pick('');
    }, [byCheque]); // eslint-disable-line react-hooks/exhaustive-deps
    const submit = () => {
        const [kind, id] = form.data.target.split(':');
        form.transform(({ target: _target, ...d }) => ({ ...d, appointment_id: kind === 'appointment' ? Number(id) : null, installment_id: kind === 'installment' ? Number(id) : null }));
        form.post(url, { preserveScroll: true, onSuccess: onClose });
    };
    const errors = form.errors as Record<string, string | undefined>;
    const [kind, targetId] = form.data.target.split(':');
    const target = { appointment_id: kind === 'appointment' ? Number(targetId) : null, installment_id: kind === 'installment' ? Number(targetId) : null };
    return (
        <Modal open onClose={onClose} title="ثبت دریافت">
            <div className="grid gap-4">
                {intro}
                {errors.receipt && <p className="text-[13px] text-bad">{errors.receipt}</p>}
                <Field label="بابت" error={errors.appointment_id ?? errors.installment_id}><ChoiceCards size="sm" columns={2} value={form.data.target} onChange={pick} options={options} /></Field>
                <Field label={`مبلغ (${moneyUnitLabel()})`} error={form.errors.amount}><MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} /></Field>
                <ReceiveFields data={form.data} setData={form.setData} errors={form.errors} cheque />
                {form.data.method === 'pos' && pos && <Suspense fallback={null}><PosSend patientId={pos.patientId} devices={pos.devices} amount={form.data.amount} target={target} onPaid={onClose} /></Suspense>}
                <Field label="یادداشت" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.amount} onClick={submit}>ثبت دریافت</button>
                </div>
            </div>
        </Modal>
    );
}
