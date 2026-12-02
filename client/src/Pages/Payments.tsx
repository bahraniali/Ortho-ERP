/**
 * «مالی»: card transfers to check, receipts to record, visits waiting for payment, overdue instalments and the
 * payments taken at the desk. The rules and the money live on the server; this page shows and sends.
 */
import { Link, router, useForm, usePage } from '@inertiajs/react';
import { useState } from 'react';
import ExportButton from '@/Components/ExportButton';
import ReceiveModal, { type ReceiveTargets } from '@/Components/ReceiveModal';
import { Badge, Card, EmptyState, Field, Modal, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { faDateTime, faDayShort, faTime, money, toPersianDigits } from '@/lib/format';
import { Cash, Check, Hourglass, Receipt, Wallet, XCircle } from '@/lib/icons';
import type { PaymentRow, SharedProps } from '@/types';

interface Row extends PaymentRow {
    patient: { id: number; name: string; mobile: string | null };
    visit: { day: string; start: string } | null;
}
interface Overdue { id: number; seq: number; due_on: string; remaining: number; plan: { id: number; title: string }; patient: { id: number; name: string; mobile: string | null } }
/** A receipt document no payment points at yet, with what the worker read from it (decisions/0075). */
interface WaitingReceipt {
    id: number;
    title: string | null;
    mime: string | null;
    source: string;
    created_at: string;
    reading: boolean;
    hint: { amount: number | null; tracking_code: string | null; card_last4: string | null } | null;
    patient: { id: number; name: string; mobile: string | null };
    balance: number;
    targets: ReceiveTargets;
}
interface Waiting { id: number; day: string; start: string; due_at: string | null; type: string; fee: number; patient: { id: number; name: string; mobile: string | null } }

/** Finance: record receipts patients sent or reception scanned, check card transfers against the account, see visits waiting for payment, overdue installments and recent payments. */
export default function Payments({ submitted, waiting, overdue, recent, receipts, can_review }: { submitted: Row[]; waiting: Waiting[]; overdue: Overdue[]; recent: Row[]; receipts: WaitingReceipt[]; can_review: boolean }) {
    const { auth } = usePage<SharedProps>().props;
    const [rejecting, setRejecting] = useState<Row | null>(null);
    const form = useForm({ approve: false, note: '' });
    const approve = (p: Row) => router.post(route('payments.review', p.id), { approve: true }, { preserveScroll: true });
    return (
        <AppLayout title="پرداخت‌ها">
            <PageHeader title="پرداخت‌ها" subtitle="واریزهای کارت‌به‌کارت برای بررسی، نوبت‌های در انتظار پرداخت، اقساط معوق و پرداخت‌های اخیر" actions={<>
                {auth?.permissions.includes('payments.adjust') && <Link href={route('incentives.index')} className="btn-secondary">جریمه و پاداش</Link>}
                {auth?.permissions.includes('payments.adjust') && <Link href={route('earnings.index')} className="btn-secondary">کارکرد پزشکان</Link>}
                {auth?.permissions.includes('payments.record') && <Link href={route('claims.index')} className="btn-secondary">طلب از بیمه</Link>}
                {auth?.permissions.includes('payments.record') && <Link href={route('cheques.index')} className="btn-secondary">چک‌ها</Link>}
                {auth?.permissions.includes('payments.record') && <Link href={route('till.show')} className="btn-secondary"><Wallet size={18} />صندوق و حسابداری</Link>}
            </>} />
            <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
                <div className="grid content-start gap-5">
                    {receipts.length > 0 && <WaitingReceipts receipts={receipts} />}
                    <Card title={<span className="flex items-center gap-2"><Receipt size={16} />کارت‌به‌کارت در انتظار بررسی {submitted.length > 0 && <Badge tone="warn">{toPersianDigits(String(submitted.length))}</Badge>}</span>} padded={false}>
                        {submitted.length ? (
                            <ul className="divide-y divide-line">
                                {submitted.map((p) => (
                                    <li key={p.id} className="grid gap-2 px-4 py-3 sm:flex sm:items-center sm:justify-between">
                                        <div className="min-w-0 text-[13px]">
                                            <p><span className="text-[15px] font-semibold">{money(p.amount)}</span> · <Link href={route('patients.show', p.patient.id)} className="font-medium hover:text-brand-700">{p.patient.name}</Link></p>
                                            <p className="text-muted">
                                                کد پیگیری <span className="ltr font-mono">{toPersianDigits(p.tracking_code ?? '—')}</span>
                                                {p.card_pan && <> · کارت <span className="ltr">{toPersianDigits(p.card_pan)}</span></>}
                                                {' · '}{faDateTime(p.created_at)}
                                            </p>
                                            {p.visit && <p className="text-faint">نوبت {faDayShort(p.visit.day)} ساعت {faTime(p.visit.start)}</p>}
                                            {p.receipt_document_id && <a href={route('documents.show', p.receipt_document_id)} target="_blank" rel="noopener" className="text-brand-700 hover:underline">دیدن رسید</a>}
                                        </div>
                                        {can_review && (
                                            <div className="flex gap-2">
                                                <button type="button" className="btn-primary min-h-10" onClick={() => approve(p)}><Check size={16} />تأیید</button>
                                                <button type="button" className="btn-secondary min-h-10" onClick={() => { form.reset(); setRejecting(p); }}><XCircle size={16} />رد</button>
                                            </div>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        ) : <EmptyState title="واریزی برای بررسی نیست." />}
                    </Card>
                    <Card title={<span className="flex items-center gap-2"><Wallet size={16} />پرداخت‌های اخیر</span>} padded={false}>
                        {recent.length ? (
                            <ul className="divide-y divide-line">
                                {recent.map((p) => (
                                    <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-[13px]">
                                        <span className="min-w-0">
                                            <span className="font-medium">{money(p.amount)}</span> · {p.patient.name}
                                            <span className="block text-[12px] text-muted">{p.method_label}{p.ref_id ? ` · ${p.ref_id}` : ''}{p.note ? ` · ${p.note}` : ''}</span>
                                        </span>
                                        <span className="shrink-0 text-left text-[12px]">
                                            <StatusDot tone={p.status === 'paid' ? 'ok' : 'idle'}>{p.status_label}</StatusDot>
                                            <span className="block text-faint">{faDateTime(p.paid_at ?? p.created_at)}</span>
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : <EmptyState title="هنوز پرداختی ثبت نشده." />}
                    </Card>
                </div>
                <div className="grid content-start gap-5">
                    <Card title={<span className="flex items-center gap-2"><Hourglass size={16} />نوبت‌های در انتظار پرداخت</span>} padded={false} className="content-start self-start">
                        {waiting.length ? (
                            <ul className="divide-y divide-line">
                                {waiting.map((w) => (
                                    <li key={w.id} className="px-4 py-2.5 text-[13px]">
                                        <p className="flex justify-between gap-2"><Link href={route('patients.show', w.patient.id)} className="font-medium hover:text-brand-700">{w.patient.name}</Link><span>{money(w.fee)}</span></p>
                                        <p className="text-muted">
                                            <Link href={route('calendar', { day: w.day })} className="hover:text-brand-700">{w.type} · {faDayShort(w.day)} {faTime(w.start)}</Link>
                                            {' · '}{w.due_at ? `مهلت ${faDateTime(w.due_at)}` : 'رسید در انتظار بررسی'}
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        ) : <EmptyState title="نوبتی منتظر پرداخت نیست." />}
                    </Card>
                    <Card title={<span className="flex items-center gap-2"><Wallet size={16} />اقساط معوق {overdue.length > 0 && <Badge tone="bad">{toPersianDigits(String(overdue.length))}</Badge>}</span>} padded={false}>
                        {overdue.length ? (
                            <ul className="divide-y divide-line">
                                {overdue.map((o) => (
                                    <li key={o.id} className="px-4 py-2.5 text-[13px]">
                                        <p className="flex justify-between gap-2"><Link href={route('patients.show', o.patient.id)} className="font-medium hover:text-brand-700">{o.patient.name}</Link><span className="text-bad">{money(o.remaining)}</span></p>
                                        <p className="text-muted">{o.plan.title} · قسط {toPersianDigits(String(o.seq))} · سررسید {faDayShort(o.due_on)}{o.patient.mobile ? <span dir="ltr"> · {o.patient.mobile}</span> : null}</p>
                                    </li>
                                ))}
                            </ul>
                        ) : <EmptyState title="قسط معوقی نیست." />}
                    </Card>
                </div>
            </div>
            {/* The page has no filters: the file holds every recorded payment, not only the recent thirty (decisions/0341). */}
            <ExportButton dataset="payments" />
            <Modal open={!!rejecting} onClose={() => setRejecting(null)} title="رد واریز">
                <div className="grid gap-3">
                    <p className="text-[13px] text-muted">نوبت آزاد نمی‌شود؛ بیمار مهلت تازه برای پرداخت می‌گیرد.</p>
                    <Field label="دلیل" error={form.errors.note}><input className="input" autoFocus value={form.data.note} onChange={(e) => form.setData('note', e.target.value)} placeholder="مثلاً: واریزی با این کد پیگیری پیدا نشد" /></Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setRejecting(null)}>انصراف</button>
                        <button type="button" className="btn-danger" disabled={!form.data.note.trim() || form.processing} onClick={() => rejecting && form.post(route('payments.review', rejecting.id), { preserveScroll: true, onSuccess: () => setRejecting(null) })}>رد واریز</button>
                    </div>
                </div>
            </Modal>
        </AppLayout>
    );
}

const SOURCES: Record<string, string> = { patient: 'از اپلیکیشن بیمار', staff: 'از همکاران مطب' };

/**
 * «رسیدهای در انتظار ثبت»: each receipt becomes a payment only when reception records it with «ثبت
 * دریافت» (prefilled from what was read), or is set aside with a reason (decisions/0075).
 */
function WaitingReceipts({ receipts }: { receipts: WaitingReceipt[] }) {
    const [recording, setRecording] = useState<WaitingReceipt | null>(null);
    const [dismissing, setDismissing] = useState<WaitingReceipt | null>(null);
    const dismiss = useForm({ note: '' });
    return (
        <Card title={<span className="flex items-center gap-2"><Receipt size={16} />رسیدهای در انتظار ثبت <Badge tone="warn">{toPersianDigits(String(receipts.length))}</Badge></span>} padded={false}>
            <ul className="divide-y divide-line">
                {receipts.map((r) => (
                    <li key={r.id} className="grid gap-2 px-4 py-3 sm:flex sm:items-center sm:justify-between">
                        <div className="min-w-0 text-[13px]">
                            <p><Link href={route('patients.show', r.patient.id)} className="font-medium hover:text-brand-700">{r.patient.name}</Link> · <a href={route('documents.show', r.id)} target="_blank" rel="noopener" className="text-brand-700 hover:underline">دیدن رسید</a></p>
                            <p className="text-muted">
                                {r.reading ? 'در حال خواندن رسید…' : r.hint ? <>خوانده‌شده: {r.hint.amount ? money(r.hint.amount) : 'مبلغ نامعلوم'}{r.hint.tracking_code && <> · پیگیری <span className="ltr font-mono">{toPersianDigits(r.hint.tracking_code)}</span></>}</> : 'متنی از رسید خوانده نشد؛ از روی تصویر وارد کنید.'}
                            </p>
                            <p className="text-faint">{SOURCES[r.source] ?? r.source} · {faDateTime(r.created_at)}</p>
                        </div>
                        <div className="flex gap-2">
                            <button type="button" className="btn-primary min-h-10" onClick={() => setRecording(r)}><Cash size={16} />ثبت دریافت</button>
                            <button type="button" className="btn-secondary min-h-10" onClick={() => { dismiss.reset(); dismiss.clearErrors(); setDismissing(r); }}><XCircle size={16} />کنار گذاشتن</button>
                        </div>
                    </li>
                ))}
            </ul>
            {recording && (
                <ReceiveModal
                    url={route('documents.receipt.record', recording.id)}
                    balance={recording.balance}
                    targets={recording.targets}
                    initial={{ method: 'card', ...(recording.hint?.amount ? { amount: recording.hint.amount } : {}), tracking_code: recording.hint?.tracking_code ?? '', card_last4: recording.hint?.card_last4 ?? '' }}
                    intro={<p className="text-[13px] text-muted">رسید {recording.patient.name}. مبلغ و کد را با <a href={route('documents.show', recording.id)} target="_blank" rel="noopener" className="text-brand-700 hover:underline">تصویر رسید</a> مقایسه کنید؛ آنچه خوانده شده فقط پیشنهاد است.</p>}
                    onClose={() => setRecording(null)}
                />
            )}
            <Modal open={!!dismissing} onClose={() => setDismissing(null)} title="کنار گذاشتن رسید">
                <div className="grid gap-4">
                    <p className="text-[13px] text-muted">رسید در مدارک بیمار می‌ماند و فقط از این فهرست بیرون می‌رود.</p>
                    <Field label="دلیل" error={dismiss.errors.note}><input className="input" autoFocus value={dismiss.data.note} onChange={(e) => dismiss.setData('note', e.target.value)} placeholder="مثلاً تکراری، رسید مطب دیگر" /></Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setDismissing(null)}>انصراف</button>
                        <button type="button" className="btn-danger" disabled={dismiss.processing || !dismiss.data.note.trim()} onClick={() => dismissing && dismiss.post(route('documents.receipt.dismiss', dismissing.id), { preserveScroll: true, onSuccess: () => setDismissing(null) })}>کنار گذاشتن</button>
                    </div>
                </div>
            </Modal>
        </Card>
    );
}
