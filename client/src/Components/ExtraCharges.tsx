/**
 * «هزینه‌های در انتظار تأیید» in «دفتر بیمار» (decisions/0185): extras the doctor's signature found
 * beyond what the treatment's price covers. The desk puts each on the account, as drafted or changed
 * with a reason, or dismisses it with a reason; nothing reaches the account without that choice.
 */
import { useForm } from '@inertiajs/react';
import { useState } from 'react';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Field, Modal } from '@/Components/ui';
import { faDate, faNum, money, moneyUnitLabel } from '@/lib/format';
import { Check, X } from '@/lib/icons';

export type ExtraCharge = { id: number; label: string; qty: number; unit_amount: number; amount: number; treatment: string; signed_at: string | null };

export default function ExtraCharges({ charges }: { charges: ExtraCharge[] }) {
    const [deciding, setDeciding] = useState<{ charge: ExtraCharge; dismiss: boolean } | null>(null);
    const form = useForm({ amount: 0, note: '', reason: '' });
    if (!charges.length) return null;
    const open = (charge: ExtraCharge, dismiss: boolean) => {
        form.setData({ amount: charge.amount, note: '', reason: '' });
        form.clearErrors();
        setDeciding({ charge, dismiss });
    };
    const changed = deciding && !deciding.dismiss && form.data.amount !== deciding.charge.amount;
    const submit = () => {
        if (!deciding) return;
        const url = route(deciding.dismiss ? 'extra_charges.dismiss' : 'extra_charges.confirm', deciding.charge.id);
        form.post(url, { preserveScroll: true, onSuccess: () => setDeciding(null) });
    };
    return (
        <div className="border-b border-line bg-sun/40">
            <p className="flex items-center gap-2 px-4 pt-3 text-[13px] font-medium">هزینه‌های در انتظار تأیید <Badge tone="warn">{faNum(charges.length)}</Badge></p>
            <ul className="divide-y divide-line">
                {charges.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]">
                        <span className="min-w-0 flex-1">
                            <span className="font-medium">{c.label}{c.qty > 1 ? ` ×${faNum(c.qty)}` : ''}</span>
                            <span className="block text-[12px] text-faint">{c.treatment}{c.signed_at ? ` · امضای پزشک ${faDate(c.signed_at)}` : ''}</span>
                        </span>
                        <span>{money(c.amount)}</span>
                        <span className="flex gap-1">
                            <button type="button" className="btn-secondary min-h-9 px-2 text-[13px]" onClick={() => open(c, false)}><Check size={16} />ثبت در حساب</button>
                            <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" aria-label="رد هزینه" onClick={() => open(c, true)}><X size={16} /></button>
                        </span>
                    </li>
                ))}
            </ul>
            <Modal open={!!deciding} onClose={() => setDeciding(null)} title={deciding?.dismiss ? 'رد هزینه' : 'ثبت هزینه در حساب بیمار'}>
                {deciding && (
                    <div className="grid gap-4">
                        <p className="text-[13px] text-muted">«{deciding.charge.label}» {faNum(deciding.charge.qty)} بار بیش از آنچه در قیمت درمان آمده انجام شده است ({money(deciding.charge.unit_amount)} هر بار).</p>
                        {deciding.dismiss ? (
                            <Field label="دلیل" error={form.errors.reason}><input className="input" autoFocus value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} placeholder="مثلاً رایگان به خاطر اشکال مطب" /></Field>
                        ) : (
                            <>
                                <Field label={`مبلغ (${moneyUnitLabel()})`} error={form.errors.amount}><MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} /></Field>
                                {changed && <Field label="دلیل تغییر مبلغ" error={form.errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>}
                            </>
                        )}
                        {(form.errors as Record<string, string>).charge && <p className="text-[12px] text-bad">{(form.errors as Record<string, string>).charge}</p>}
                        <div className="flex justify-end gap-2">
                            <button type="button" className="btn-secondary" onClick={() => setDeciding(null)}>انصراف</button>
                            <button type="button" className={deciding.dismiss ? 'btn-danger' : 'btn-primary'} disabled={form.processing || (deciding.dismiss ? !form.data.reason.trim() : !!changed && !form.data.note.trim())} onClick={submit}>{deciding.dismiss ? 'رد هزینه' : 'ثبت در حساب'}</button>
                        </div>
                    </div>
                )}
            </Modal>
        </div>
    );
}
