/**
 * «طلب از بیمه» (decisions/0214): what the clinic's contracted insurers owe for treatments they cover. Each
 * claim opens when a covered treatment starts (waiting for its contract's signature when there is one), is
 * marked sent with the insurer's reference, collects the insurer's payments and is closed; at close the
 * shortfall goes to the patient's account, as the signed contract says (owner's choice 2026-11-02).
 * The amounts are the server's; this page never computes the shortfall it charges.
 */
import { Link, router, useForm, usePage } from '@inertiajs/react';
import { useState } from 'react';
import InsurerReport, { type InsurerReportData } from '@/Components/insurance/InsurerReport';
import JalaliDateInput from '@/Components/JalaliDateInput';
import MoneyInput from '@/Components/MoneyInput';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDate, money } from '@/lib/format';
import type { SharedProps } from '@/types';

type Status = 'awaiting_contract' | 'open' | 'submitted' | 'closed' | 'cancelled';
interface Claim {
    id: number;
    insurer: { id: number; name: string };
    patient: { id: number; name: string };
    treatment: { id: number; service: string };
    amount: number;
    received: number;
    status: Status;
    status_label: string;
    submitted_on: string | null;
    reference: string | null;
    shortfall: number;
    created_at: string;
}
interface Props { claims: Claim[]; group: 'open' | 'closed'; insurer: number | null; insurers: Array<{ id: number; name: string }>; can_close: boolean; report: InsurerReportData }

const TONES: Record<Status, 'gray' | 'warn' | 'brand' | 'ok'> = { awaiting_contract: 'gray', open: 'warn', submitted: 'brand', closed: 'ok', cancelled: 'gray' };
const today = () => new Date().toISOString().slice(0, 10);

/** «ارسال به بیمه»: the day the claim went to the insurer and its reference. */
function SubmitSheet({ claim, onClose }: { claim: Claim; onClose: () => void }) {
    const form = useForm({ submitted_on: claim.submitted_on ?? today(), reference: claim.reference ?? '' });
    const errors = form.errors as Record<string, string>;
    return (
        <Modal open onClose={onClose} title={`ارسال به ${claim.insurer.name}`}>
            <div className="grid gap-3">
                <Field label="تاریخ ارسال" error={errors.submitted_on}><JalaliDateInput value={form.data.submitted_on} onChange={(v) => form.setData('submitted_on', v)} /></Field>
                <Field label="شمارهٔ پیگیری بیمه (اختیاری)" error={errors.reference ?? errors.claim}><input className="input ltr" value={form.data.reference} onChange={(e) => form.setData('reference', e.target.value)} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('claims.submit', claim.id), { preserveScroll: true, onSuccess: onClose })}>ثبت</button>
                </div>
            </div>
        </Modal>
    );
}

/** «دریافت از بیمه»: an amount up to what is still owed, and its day. */
function ReceiveSheet({ claim, onClose }: { claim: Claim; onClose: () => void }) {
    const left = claim.amount - claim.received;
    const form = useForm({ amount: left, received_on: today(), note: '' });
    const errors = form.errors as Record<string, string>;
    return (
        <Modal open onClose={onClose} title={`دریافت از ${claim.insurer.name}`}>
            <div className="grid gap-3">
                <Field label="مبلغ" hint={`ماندهٔ طلب: ${money(left)}`} error={errors.amount ?? errors.claim}><MoneyInput value={form.data.amount} onChange={(v) => form.setData('amount', v)} /></Field>
                <Field label="تاریخ دریافت" error={errors.received_on}><JalaliDateInput value={form.data.received_on} onChange={(v) => form.setData('received_on', v)} /></Field>
                <Field label="یادداشت (اختیاری)" error={errors.note}><input className="input" value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || form.data.amount <= 0} onClick={() => form.post(route('claims.receive', claim.id), { preserveScroll: true, onSuccess: onClose })}>ثبت دریافت</button>
                </div>
            </div>
        </Modal>
    );
}

export default function Claims({ claims, group, insurer, insurers, can_close, report }: Props) {
    const { auth } = usePage<SharedProps>().props;
    const [sheet, setSheet] = useState<{ claim: Claim; kind: 'submit' | 'receive' } | null>(null);
    const show = (next: { group?: string; insurer?: number | null }) => router.get(route('claims.index'), { group: next.group ?? group, insurer: (next.insurer === undefined ? insurer : next.insurer) || undefined }, { preserveScroll: true });
    const close = async (c: Claim) => {
        const shortfall = c.amount - c.received;
        const text = shortfall > 0 ? `${money(shortfall)} که ${c.insurer.name} نپرداخته، طبق قرارداد امضاشده به حساب ${c.patient.name} می‌رود. طلب بسته شود؟` : 'همهٔ طلب دریافت شده است. بسته شود؟';
        if (await ask(text, { ok: 'بستن طلب', danger: shortfall > 0 })) router.post(route('claims.close', c.id), {}, { preserveScroll: true });
    };
    const open = claims.reduce((s, c) => s + c.amount - c.received, 0);
    return (
        <AppLayout title="طلب از بیمه">
            <PageHeader title="طلب از بیمه" subtitle="سهم بیمه از درمان‌هایی که بیمه پوشش می‌دهد. با شروع درمان باز می‌شود؛ هنگام بستن، کسری به حساب بیمار می‌رود." actions={auth?.permissions.includes('settings.manage') && <Link href={route('settings.insurers')} className="btn-secondary">بیمه‌ها و پوشش</Link>} />
            <InsurerReport report={report} />
            <div className="mb-4 flex flex-wrap items-center gap-3">
                <ChoiceCards size="sm" columns={2} value={group} onChange={(v) => show({ group: v })} options={[{ value: 'open', label: 'باز' }, { value: 'closed', label: 'بسته' }]} />
                {insurers.length > 1 && (
                    <select className="input w-auto" value={insurer ?? ''} onChange={(e) => show({ insurer: Number(e.target.value) || null })} aria-label="بیمه">
                        <option value="">همهٔ بیمه‌ها</option>
                        {insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                )}
                {group === 'open' && claims.length > 0 && <span className="text-[13px] text-muted">ماندهٔ طلب: <span className="font-semibold text-ink">{money(open)}</span></span>}
            </div>
            {!claims.length ? <Card><EmptyState title={group === 'open' ? 'طلب بازی نیست' : 'هنوز طلبی بسته نشده است'} /></Card> : (
                <Card padded={false}>
                    <ul className="divide-y divide-line">
                        {claims.map((c) => {
                            const active = c.status === 'open' || c.status === 'submitted';
                            return (
                                <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px] sm:px-5">
                                    <div className="min-w-0 flex-1">
                                        <p className="flex flex-wrap items-center gap-2">
                                            <Link href={route('patients.show', c.patient.id)} className="font-medium hover:text-brand-700">{c.patient.name}</Link>
                                            <span className="text-muted">{c.treatment.service} · {c.insurer.name}</span>
                                            <Badge tone={TONES[c.status]}>{c.status_label}</Badge>
                                        </p>
                                        <p className="mt-1 text-muted">
                                            طلب {money(c.amount)} · دریافت‌شده {money(c.received)}
                                            {c.status === 'closed' && c.shortfall > 0 && <> · کسور به حساب بیمار {money(c.shortfall)}</>}
                                            {' · '}باز شده {faDate(c.created_at)}
                                            {c.submitted_on && <> · ارسال {faDate(c.submitted_on)}{c.reference ? ` (${c.reference})` : ''}</>}
                                        </p>
                                    </div>
                                    {active && (
                                        <span className="flex flex-wrap gap-1">
                                            <button type="button" className="btn-ghost text-[13px]" onClick={() => setSheet({ claim: c, kind: 'submit' })}>{c.status === 'submitted' ? 'ویرایش ارسال' : 'ارسال به بیمه'}</button>
                                            {c.received < c.amount && <button type="button" className="btn-ghost text-[13px]" onClick={() => setSheet({ claim: c, kind: 'receive' })}>دریافت</button>}
                                            {can_close && <button type="button" className="btn-secondary text-[13px]" onClick={() => close(c)}>بستن</button>}
                                        </span>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </Card>
            )}
            {sheet?.kind === 'submit' && <SubmitSheet claim={sheet.claim} onClose={() => setSheet(null)} />}
            {sheet?.kind === 'receive' && <ReceiveSheet claim={sheet.claim} onClose={() => setSheet(null)} />}
        </AppLayout>
    );
}
