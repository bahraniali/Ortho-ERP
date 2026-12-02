/**
 * The doctor's lab work in the clinic (decisions/0021): a treatment plan from ORTHO Lab and the
 * doctor's decision on it, and lab invoices with a pay button. Plans and invoices are read live
 * from the lab; amounts are rials here (the server converts the lab's tomans).
 */
import { router } from '@inertiajs/react';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Field, Modal } from '@/Components/ui';
import { faDate, faNum, toman } from '@/lib/format';
import { getJson, JsonError } from '@/lib/http';
import { Check, CreditCard, Loader2, Message, Pencil, Wallet, XCircle } from '@/lib/icons';

interface Plan {
    id: number;
    version_no: number;
    status: string;
    treatment_summary: string | null;
    limitations: string | null;
    duration_weeks: number | null;
    upper_stages: number | null;
    lower_stages: number | null;
    animation_url: string | null;
    price_rials: number | null;
    installments: Array<{ label: string; amount_rials: number | null; due: string | null }>;
    doctor_note: string | null;
    published_at: string | null;
    decided_at: string | null;
}

export const PLAN_STATUS: Record<string, { label: string; tone: 'brand' | 'ok' | 'warn' | 'bad' | 'gray' }> = {
    published: { label: 'منتظر تصمیم شما', tone: 'warn' },
    approved: { label: 'تأیید شد', tone: 'ok' },
    revision_requested: { label: 'درخواست اصلاح', tone: 'brand' },
    rejected: { label: 'رد شد', tone: 'bad' },
    withdrawn: { label: 'پس گرفته شد', tone: 'gray' },
    superseded: { label: 'نسخهٔ قدیمی', tone: 'gray' },
};

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** The plans of one order; the open one can be approved, questioned, sent back or rejected. */
export function PlansModal({ orderId, code, onClose }: { orderId: number; code: string | null; onClose: () => void }) {
    const [data, setData] = useState<{ awaiting: boolean; plans: Plan[] } | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    const [mode, setMode] = useState<'question' | 'revision' | 'reject' | null>(null);
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const key = useMemo(newKey, []);
    useEffect(() => {
        getJson<{ awaiting: boolean; plans: Plan[] }>(route('lab.orders.plans', orderId)).then(setData, (e) => setFailed(e instanceof JsonError ? e.message : 'خطا در دریافت طرح درمان'));
    }, [orderId]);
    const send = (decision: 'approve' | 'question' | 'revision' | 'reject') =>
        router.post(route('lab.orders.decide', { order: orderId, plan: open!.id }), { decision, body: decision === 'approve' ? null : text, key: `${key}-${decision}` }, { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false), onSuccess: onClose });
    const open = data?.plans.find((p) => p.status === 'published') ?? null;
    const shown = open ?? data?.plans[0] ?? null;
    const MODE_LABEL = { question: 'سؤال از لابراتوار', revision: 'چه چیزی اصلاح شود؟', reject: 'دلیل رد طرح' } as const;
    return (
        <Modal open onClose={onClose} title={`طرح درمان ${code ?? ''}`} wide>
            {!data && !failed && <p className="flex items-center gap-2 text-[13px] text-muted"><Loader2 size={16} className="animate-spin" />در حال دریافت از لابراتوار…</p>}
            {failed && <p role="alert" className="text-[13px] text-bad">{failed}</p>}
            {data && !shown && <p className="text-[13px] text-muted">لابراتوار هنوز طرحی برای این سفارش نفرستاده است.</p>}
            {shown && (
                <div className="grid gap-4">
                    <p className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">نسخهٔ {faNum(shown.version_no)}</span>
                        <Badge tone={PLAN_STATUS[shown.status]?.tone ?? 'gray'}>{PLAN_STATUS[shown.status]?.label ?? shown.status}</Badge>
                        {shown.published_at && <span className="text-[12px] text-faint">ارسال {faDate(shown.published_at)}</span>}
                    </p>
                    {shown.treatment_summary && <p className="whitespace-pre-line text-[13px]">{shown.treatment_summary}</p>}
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-canvas p-3 text-[13px] sm:grid-cols-4">
                        <div><dt className="text-faint">مراحل فک بالا</dt><dd className="font-medium">{shown.upper_stages === null ? '—' : faNum(shown.upper_stages)}</dd></div>
                        <div><dt className="text-faint">مراحل فک پایین</dt><dd className="font-medium">{shown.lower_stages === null ? '—' : faNum(shown.lower_stages)}</dd></div>
                        <div><dt className="text-faint">مدت درمان</dt><dd className="font-medium">{shown.duration_weeks ? `${faNum(shown.duration_weeks)} هفته` : '—'}</dd></div>
                        <div><dt className="text-faint">هزینه</dt><dd className="font-medium">{toman(shown.price_rials)}</dd></div>
                    </dl>
                    {shown.limitations && <p className="text-[13px] text-warn">محدودیت‌ها: {shown.limitations}</p>}
                    {shown.doctor_note && <p className="text-[13px] text-muted">یادداشت لابراتوار: {shown.doctor_note}</p>}
                    {shown.animation_url && <a href={shown.animation_url} target="_blank" rel="noreferrer noopener" className="btn-secondary w-fit text-[13px]">دیدن انیمیشن طرح</a>}
                    {shown.installments.length > 0 && (
                        <ul className="grid gap-1 text-[13px]">
                            {shown.installments.map((i, n) => <li key={n} className="flex justify-between"><span>{i.label}{i.due && <span className="text-faint"> · {faDate(i.due)}</span>}</span><span>{toman(i.amount_rials)}</span></li>)}
                        </ul>
                    )}
                    {open && (
                        <div className="grid gap-3 border-t border-line pt-4">
                            {mode && (
                                <Field label={MODE_LABEL[mode]}>
                                    <textarea className="input min-h-20" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
                                </Field>
                            )}
                            <div className="flex flex-wrap justify-end gap-2">
                                {mode ? (
                                    <>
                                        <button type="button" className="btn-secondary" onClick={() => setMode(null)}>انصراف</button>
                                        <button type="button" className={mode === 'reject' ? 'btn-danger' : 'btn-primary'} disabled={busy || !text.trim()} onClick={() => send(mode)}>{busy && <Loader2 size={16} className="animate-spin" />}ارسال</button>
                                    </>
                                ) : (
                                    <>
                                        <button type="button" className="btn-ghost text-bad" onClick={() => setMode('reject')}><XCircle size={16} />رد طرح</button>
                                        <button type="button" className="btn-secondary" onClick={() => setMode('question')}><Message size={16} />سؤال</button>
                                        <button type="button" className="btn-secondary" onClick={() => setMode('revision')}><Pencil size={16} />درخواست اصلاح</button>
                                        <button type="button" className="btn-primary" disabled={busy} onClick={() => send('approve')}>{busy && <Loader2 size={16} className="animate-spin" />}<Check size={16} />تأیید طرح</button>
                                    </>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </Modal>
    );
}

export interface LabInvoice {
    id: number;
    number: string | null;
    title: string | null;
    status: string;
    total_rials: number;
    paid_rials: number;
    due_rials: number;
    case_code: string | null;
    patient_id: number | null;
    issued_at: string | null;
    installments: Array<{ id: number | null; label: string; amount_rials: number; paid_rials: number; due_date: string; blocking: boolean; overdue: boolean }>;
}

/**
 * One invoice line: number, what it is for, what is left, and «پرداخت» while something is due;
 * `onCard` adds «کارت‌به‌کارت» (decisions/0034).
 */
export function InvoiceRow({ i, canPay, onCard }: { i: LabInvoice; canPay: boolean; onCard?: (i: LabInvoice) => void }) {
    const overdue = i.installments.some((n) => n.overdue);
    return (
        <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
            <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{i.title ?? 'صورت‌حساب'}</span>
                    {i.number && <span className="ltr font-mono text-[12px] text-faint">{i.number}</span>}
                    {i.case_code && <Badge tone="gray">{i.case_code}</Badge>}
                    {overdue && <Badge tone="bad">قسط معوق</Badge>}
                </p>
                <p className="mt-0.5 text-muted">مبلغ {toman(i.total_rials)} · پرداخت‌شده {toman(i.paid_rials)}{i.issued_at && ` · ${faDate(i.issued_at)}`}</p>
            </div>
            {i.due_rials > 0 ? (
                canPay ? (
                    <span className="flex flex-wrap gap-2">
                        {onCard && <button type="button" className="btn-secondary text-[13px]" onClick={() => onCard(i)}><CreditCard size={15} />کارت‌به‌کارت</button>}
                        <button type="button" className="btn-primary text-[13px]" onClick={() => router.post(route('lab.invoices.pay', i.id), {}, { preserveScroll: true })}>
                            <Wallet size={15} />پرداخت {toman(i.due_rials)}
                        </button>
                    </span>
                ) : <Badge tone="warn">مانده {toman(i.due_rials)}</Badge>
            ) : <Badge tone="ok">تسویه</Badge>}
        </li>
    );
}

/** One patient's lab invoices, read when the card opens. */
export function PatientLabInvoices({ patientId, canPay }: { patientId: number; canPay: boolean }) {
    const [invoices, setInvoices] = useState<LabInvoice[] | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    useEffect(() => {
        getJson<{ invoices: LabInvoice[] }>(route('lab.patient_invoices', patientId)).then((r) => setInvoices(r.invoices), (e) => setFailed(e instanceof JsonError ? e.message : 'خطا در دریافت صورت‌حساب‌ها'));
    }, [patientId]);
    if (failed) return <p className="px-4 py-2 text-[12px] text-bad">{failed}</p>;
    if (!invoices) return <p className="flex items-center gap-2 px-4 py-2 text-[12px] text-muted"><Loader2 size={14} className="animate-spin" />صورت‌حساب‌های لابراتوار…</p>;
    if (!invoices.length) return null;
    return (
        <div className="border-t border-line">
            <p className="px-4 pt-3 text-[12px] font-medium text-faint">صورت‌حساب‌های لابراتوار</p>
            <ul className="divide-y divide-line">{invoices.map((i) => <InvoiceRow key={i.id} i={i} canPay={canPay} />)}</ul>
        </div>
    );
}
