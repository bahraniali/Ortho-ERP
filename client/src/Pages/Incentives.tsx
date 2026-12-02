/**
 * «جریمه و پاداش» (phase 4.8, decisions/0080): the clinic's rule for each event, saved as a new
 * version that new contracts print, and the penalties and rewards the system suggests from what
 * happened to patients who signed them, each approved into the ledger or dismissed by finance.
 */
import { router, useForm } from '@inertiajs/react';
import { useState } from 'react';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, Field, Modal, NumberInput, PageHeader, Toggle } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faNum, money, moneyUnitLabel } from '@/lib/format';
import { Check, XCircle } from '@/lib/icons';

interface Rule { event: string; label: string; kind: 'penalty' | 'reward'; param_label: string | null; rule: { id: number; version: number; amount: number; param: number; active: boolean } | null }
interface Suggestion { id: number; kind: 'penalty' | 'reward'; amount: number; detail: string; created_at: string; rule: string; patient: { id: number; name: string } }

function RuleCard({ r }: { r: Rule }) {
    const form = useForm({ event: r.event, amount: r.rule?.amount ?? 0, param: r.rule?.param ?? 24, active: r.rule?.active ?? false });
    return (
        <Card title={<span className="flex items-center gap-2">{r.label}<Badge tone={r.kind === 'penalty' ? 'bad' : 'ok'}>{r.kind === 'penalty' ? 'جریمه' : 'پاداش'}</Badge></span>} actions={<span className="text-[12px] text-muted">{r.rule ? `نسخهٔ ${faNum(r.rule.version)}` : 'تعریف نشده'}</span>}>
            <div className="grid gap-3">
                <Toggle checked={form.data.active} onChange={(v) => form.setData('active', v)} label="در قراردادهای تازه بیاید" />
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={`${r.kind === 'penalty' ? 'مبلغ جریمه' : 'مبلغ پاداش (تخفیف)'} (${moneyUnitLabel()})`} error={form.errors.amount}><MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} /></Field>
                    {r.param_label && <Field label={r.param_label} error={form.errors.param}><NumberInput className="input" value={form.data.param} onChange={(e) => form.setData('param', Number(e.target.value || 0))} /></Field>}
                </div>
                <div className="flex justify-end"><button type="button" className="btn-secondary" disabled={form.processing || !form.data.amount} onClick={() => form.put(route('incentives.rules'), { preserveScroll: true })}><Check size={16} />ذخیره به‌عنوان نسخهٔ تازه</button></div>
            </div>
        </Card>
    );
}

export default function Incentives({ rules, suggestions }: { rules: Rule[]; suggestions: Suggestion[] }) {
    const [dismissing, setDismissing] = useState<Suggestion | null>(null);
    const dismiss = useForm({ approve: false, note: '' });
    return (
        <AppLayout title="جریمه و پاداش">
            <PageHeader title="جریمه و پاداش" subtitle="قانون‌ها در قرارداد درمان چاپ می‌شوند و فقط برای بیمارانی که آن را امضا کرده‌اند، از روز امضا، به کار می‌روند. سامانه پیشنهاد می‌دهد و تا تأیید شما چیزی در حساب بیمار ثبت نمی‌شود." />
            <div className="grid gap-5">
                <Card title="پیشنهادهای در انتظار تأیید" padded={false}>
                    {suggestions.length ? (
                        <ul className="divide-y divide-line">
                            {suggestions.map((s) => (
                                <li key={s.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                                    <Badge tone={s.kind === 'penalty' ? 'bad' : 'ok'}>{s.kind === 'penalty' ? 'جریمه' : 'پاداش'}</Badge>
                                    <div className="flex-1">
                                        <p className="font-medium"><a className="text-brand-700" href={route('patients.show', s.patient.id)}>{s.patient.name}</a> · {money(s.amount)}</p>
                                        <p className="text-muted">{s.detail} · {s.rule} · {faDateTime(s.created_at)}</p>
                                    </div>
                                    <button type="button" className="btn-primary min-h-9 px-3" onClick={() => router.post(route('incentives.decide', s.id), { approve: true }, { preserveScroll: true })}><Check size={16} />تأیید و ثبت در حساب</button>
                                    <button type="button" className="btn-ghost min-h-9 px-2 text-bad" onClick={() => { dismiss.reset(); setDismissing(s); }}><XCircle size={16} />رد</button>
                                </li>
                            ))}
                        </ul>
                    ) : <p className="px-5 py-6 text-center text-[13px] text-muted">پیشنهادی در انتظار نیست.</p>}
                </Card>
                <div className="grid gap-4 lg:grid-cols-2">{rules.map((r) => <RuleCard key={`${r.event}:${r.rule?.version ?? 0}`} r={r} />)}</div>
            </div>
            <Modal open={!!dismissing} onClose={() => setDismissing(null)} title="رد پیشنهاد">
                <div className="grid gap-4">
                    <Field label="دلیل" error={dismiss.errors.note}><input className="input" autoFocus value={dismiss.data.note} onChange={(e) => dismiss.setData('note', e.target.value)} /></Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setDismissing(null)}>انصراف</button>
                        <button type="button" className="btn-danger" disabled={dismiss.processing || !dismiss.data.note.trim()} onClick={() => dismissing && dismiss.post(route('incentives.decide', dismissing.id), { preserveScroll: true, onSuccess: () => setDismissing(null) })}>رد پیشنهاد</button>
                    </div>
                </div>
            </Modal>
        </AppLayout>
    );
}
