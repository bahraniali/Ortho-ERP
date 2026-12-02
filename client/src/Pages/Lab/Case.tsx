/**
 * One ORTHO Lab case in the clinic (decisions/0034): everything the lab's old doctor panel showed
 * and let a doctor or secretary do. Phases, the draft's order form, documents, the conversation with
 * the lab, treatment plans and clinical actions with the doctor's decision, batches and parcels,
 * and the case's invoices. Read live from the lab on every visit; amounts are rials (shown in
 * tomans). Deciding, unapproving, revising and paying are offered to a clinician or the owner only
 * (`can_decide`, `canPay`); the server and the lab check again.
 */
import { Link, router, usePage } from '@inertiajs/react';
import { useMemo, useState, type ReactNode } from 'react';
import JalaliDateInput from '@/Components/JalaliDateInput';
import { CardPayModal, OrderFields, type BracketBrand, type FormField } from '@/Components/LabDesk';
import { PLAN_STATUS } from '@/Components/LabWork';
import { Badge, Card, EmptyState, Field, Modal, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ask } from '@/lib/confirm';
import { faDate, faDateTime, faNum, toman } from '@/lib/format';
import { JsonError, uploadFile } from '@/lib/http';
import { ArrowRight, Check, CheckCircle2, CreditCard, Download, FileText, Loader2, Message, Package, Pencil, Play, RefreshCw, Send, Trash2, Upload, Wallet, XCircle } from '@/lib/icons';
import { CASE_STATUS } from './Cases';

interface Decision { decision: string; body: string | null; created_at: string | null }
interface Plan { id: number; version_no: number; status: string; treatment_summary: string | null; limitations: string | null; duration_weeks: number | null; upper_stages: number | null; lower_stages: number | null; animation_url: string | null; has_video: boolean; price_rials: number | null; installments: Array<{ label: string; amount_rials: number | null; due_days: number | null }>; doctor_note: string | null; published_at: string | null; decided_at: string | null; decisions: Decision[] }
interface ActionSet { id: number; version_no: number; status: string; note: string | null; published_at: string | null; items: Array<{ id: number; action_type: string; jaw: string; stage_from: number; stage_to: number; teeth: number[]; doctor_instruction: string | null }>; decisions: Decision[] }
interface Batch { id: number; label: string; status: string; stage_from: number; stage_to: number; aligners: number; needed_by: string | null; doctor_approved_at: string | null }
interface Shipment { id: number; status: string; carrier: string | null; tracking_code: string | null; shipped_at: string | null; delivered_at: string | null; batches: string[] }
interface Installment { id: number; label: string; amount_rials: number; paid_rials: number; due_date: string; blocking: boolean; overdue: boolean }
interface Invoice { id: number; number: string | null; title: string | null; status: string; total_rials: number; paid_rials: number; due_rials: number; installments: Installment[] }
interface Address { id: number; title: string; address: string; is_default?: boolean }
interface OrderForm { fields: FormField[]; order_data: Record<string, unknown>; brackets: BracketBrand[]; tooth_statuses: Record<string, string>; addresses: Address[]; shipping: { address_id?: number | null } | null }

interface Props {
    case: { id: number; code: string | null; status: string; patient: string | null; service: string | null; submitted_at: string | null; due_date: string | null; completed_at: string | null; cancel_reason: string | null; clinic_patient_id: number | null };
    steps: Array<{ key: string; label: string; status: string }>;
    documents: Array<{ id: number; label: string | null; name: string; ext: string; size: number; review_status: string; review_note: string | null; created_at: string | null }>;
    requirements: Array<{ key: string; label: string; required: boolean }>;
    messages: Array<{ id: number; kind: string; body: string; author: string | null; from_doctor: boolean; resolved_at: string | null; created_at: string | null }>;
    plans: Plan[];
    action_types: Record<string, { label?: string } | string>;
    action_sets: ActionSet[];
    production: { batches: Batch[]; shipments: Shipment[]; awaiting_doctor: number | null; can_refine: boolean } | null;
    billing: { invoices: Invoice[]; credit_rials: number; pending_targets: number[] } | null;
    order_form: OrderForm | null;
    can_decide: boolean;
    canPay: boolean;
    card: { number?: string | null; holder?: string | null; bank?: string | null } | null;
}

const BATCH_STATUS: Record<string, string> = { awaiting_doctor: 'منتظر تأیید شما', queued: 'در صف ساخت', in_production: 'در حال ساخت', ready: 'آماده ارسال', shipped: 'ارسال شد', delivered: 'تحویل شد' };
const SHIPMENT_STATUS: Record<string, string> = { preparing: 'در حال آماده‌سازی', shipped: 'در راه', delivered: 'تحویل شد' };
const DOC_REVIEW: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'idle' }> = { pending: { label: 'در انتظار بررسی', tone: 'idle' }, accepted: { label: 'پذیرفته شد', tone: 'ok' }, rejected: { label: 'نیاز به ارسال دوباره', tone: 'bad' } };
const DECISION_LABEL: Record<string, string> = { approve: 'تأیید', question: 'سؤال', revision: 'درخواست اصلاح', reject: 'رد' };
const STEP_TONE: Record<string, 'ok' | 'warn' | 'idle'> = { done: 'ok', active: 'warn', current: 'warn' };

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const post = (url: string, data: Record<string, unknown> = {}, onDone?: () => void) => router.post(url, data as never, { preserveScroll: true, onSuccess: onDone });
const typeLabel = (types: Props['action_types'], key: string) => {
    const t = types[key];
    return typeof t === 'string' ? t : t?.label ?? key;
};

export default function LabCase(p: Props) {
    const c = p.case;
    const title = `${c.code ?? 'پرونده'} · ${c.patient ?? 'بیمار'}`;
    return (
        <AppLayout title={title}>
            <PageHeader
                title={<span className="flex flex-wrap items-center gap-2">{title}<Badge tone="gray">{CASE_STATUS[c.status] ?? c.status}</Badge></span>}
                subtitle={[c.service, c.submitted_at && `ارسال ${faDate(c.submitted_at)}`, c.due_date && `موعد ${faDate(c.due_date)}`].filter(Boolean).join(' · ')}
                actions={
                    <div className="flex flex-wrap gap-2">
                        <Link href={route('lab.cases')} className="btn-ghost"><ArrowRight size={18} />همهٔ پرونده‌ها</Link>
                        {c.clinic_patient_id && <Link href={route('patients.show', c.clinic_patient_id)} className="btn-secondary">پروندهٔ بیمار</Link>}
                        {c.status !== 'draft' && <ReorderButton caseId={c.id} />}
                    </div>
                }
            />
            {c.cancel_reason && <p role="status" className="mb-4 rounded-xl border border-line bg-peach px-3 py-2 text-[13px] text-peach-ink">لغو شده: {c.cancel_reason}</p>}
            <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                <div className="grid content-start gap-5">
                    {p.steps.length > 0 && <Steps steps={p.steps} />}
                    {p.order_form && <DraftOrder caseId={c.id} form={p.order_form} />}
                    {p.plans.length > 0 && <Plans caseId={c.id} plans={p.plans} canDecide={p.can_decide} />}
                    {p.action_sets.length > 0 && <ActionSets caseId={c.id} sets={p.action_sets} types={p.action_types} canDecide={p.can_decide} />}
                    {p.production && (p.production.batches.length > 0 || p.production.shipments.length > 0) && <Production caseId={c.id} production={p.production} canDecide={p.can_decide} status={c.status} />}
                    <Messages caseId={c.id} messages={p.messages} />
                </div>
                <div className="grid content-start gap-5">
                    <Documents caseId={c.id} draft={c.status === 'draft'} documents={p.documents} requirements={p.requirements} />
                    {p.billing && p.billing.invoices.length > 0 && <Billing billing={p.billing} canPay={p.canPay} card={p.card} />}
                </div>
            </div>
        </AppLayout>
    );
}

function Steps({ steps }: { steps: Props['steps'] }) {
    return (
        <Card title="مراحل">
            <ol className="flex flex-wrap gap-x-4 gap-y-2 text-[13px]">
                {steps.map((s) => <li key={s.key}><StatusDot tone={STEP_TONE[s.status] ?? 'idle'}>{s.label}</StatusDot></li>)}
            </ol>
        </Card>
    );
}

function ReorderButton({ caseId }: { caseId: number }) {
    const again = async () => {
        if (await ask('سفارش تازه‌ای با پاسخ‌های همین سفارش ساخته شود؟', { ok: 'سفارش دوباره' })) post(route('lab.cases.reorder', caseId));
    };
    return <button type="button" className="btn-secondary" onClick={again}><RefreshCw size={18} />سفارش دوباره</button>;
}

/** The draft: the service's form, the delivery address, save, send and throw away. */
function DraftOrder({ caseId, form }: { caseId: number; form: OrderForm }) {
    const errors = (usePage().props.errors ?? {}) as Record<string, string>;
    const [data, setData] = useState<Record<string, unknown>>(form.order_data ?? {});
    const [addressId, setAddressId] = useState<number | null>(form.shipping?.address_id ?? form.addresses.find((a) => a.is_default)?.id ?? null);
    const [busy, setBusy] = useState(false);
    const save = (then?: () => void) =>
        router.put(route('lab.cases.order', caseId), { order_data: data, address_id: addressId } as never, { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false), onSuccess: then });
    const submit = () => save(() => post(route('lab.cases.submit', caseId)));
    const destroy = async () => {
        if (await ask('این پیش‌نویس و مدارکش حذف شود؟')) router.delete(route('lab.cases.destroy', caseId));
    };
    return (
        <Card title="فرم سفارش (پیش‌نویس)">
            <div className="grid gap-4">
                <OrderFields fields={form.fields} data={data} onChange={setData} brackets={form.brackets ?? []} toothStatuses={form.tooth_statuses ?? {}} errors={errors} />
                <Field label="نشانی ارسال" error={errors.address_id} hint={form.addresses.length ? undefined : 'نشانی را در «حساب لابراتوار» اضافه کنید.'}>
                    <select className="input" value={addressId ?? ''} onChange={(e) => setAddressId(e.target.value ? Number(e.target.value) : null)}>
                        <option value="">انتخاب نشانی</option>
                        {form.addresses.map((a) => <option key={a.id} value={a.id}>{a.title} · {a.address}</option>)}
                    </select>
                </Field>
                {errors.case && <p role="alert" className="text-[13px] text-bad">{errors.case}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" className="btn-ghost text-bad" onClick={destroy}><Trash2 size={16} />حذف پیش‌نویس</button>
                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => save()}>ذخیره</button>
                    <button type="button" className="btn-primary" disabled={busy} onClick={submit}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}ارسال برای لابراتوار</button>
                </div>
            </div>
        </Card>
    );
}

/** A decision box shared by plans and clinical actions: approve, or write a question or a change. */
function DecisionBar({ url, allowReject, canDecide }: { url: string; allowReject: boolean; canDecide: boolean }) {
    const [mode, setMode] = useState<'question' | 'revision' | 'reject' | null>(null);
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const key = useMemo(newKey, []);
    const send = (decision: string) =>
        router.post(url, { decision, body: decision === 'approve' ? null : text, key: `${key}-${decision}` }, { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false), onSuccess: () => { setMode(null); setText(''); } });
    if (mode) {
        return (
            <div className="grid gap-2 border-t border-line pt-3">
                <Field label={mode === 'question' ? 'سؤال از لابراتوار' : mode === 'reject' ? 'دلیل رد' : 'چه چیزی اصلاح شود؟'}>
                    <textarea className="input min-h-20" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
                </Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={() => setMode(null)}>انصراف</button>
                    <button type="button" className={mode === 'reject' ? 'btn-danger' : 'btn-primary'} disabled={busy || !text.trim()} onClick={() => send(mode)}>{busy && <Loader2 size={16} className="animate-spin" />}ارسال</button>
                </div>
            </div>
        );
    }
    return (
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
            {canDecide && allowReject && <button type="button" className="btn-ghost text-bad" onClick={() => setMode('reject')}><XCircle size={16} />رد</button>}
            <button type="button" className="btn-secondary" onClick={() => setMode('question')}><Message size={16} />سؤال</button>
            {canDecide && <button type="button" className="btn-secondary" onClick={() => setMode('revision')}><Pencil size={16} />درخواست اصلاح</button>}
            {canDecide ? (
                <button type="button" className="btn-primary" disabled={busy} onClick={() => send('approve')}>{busy && <Loader2 size={16} className="animate-spin" />}<Check size={16} />تأیید</button>
            ) : <span className="self-center text-[12px] text-muted">تأیید با پزشک یا مدیر مطب است.</span>}
        </div>
    );
}

function DecisionLog({ decisions }: { decisions: Decision[] }) {
    if (!decisions.length) return null;
    return (
        <ul className="grid gap-1 text-[12px] text-muted">
            {decisions.map((d, i) => <li key={i}>{DECISION_LABEL[d.decision] ?? d.decision}{d.created_at && ` · ${faDate(d.created_at)}`}{d.body && `: ${d.body}`}</li>)}
        </ul>
    );
}

function Plans({ caseId, plans, canDecide }: { caseId: number; plans: Plan[]; canDecide: boolean }) {
    const unapprove = async () => {
        if (await ask('تأیید طرح برداشته شود تا دوباره تصمیم بگیرید؟', { ok: 'برداشتن تأیید', danger: true })) post(route('lab.cases.unapprove', caseId));
    };
    return (
        <Card title="طرح درمان">
            <ul className="grid gap-5">
                {plans.map((plan) => (
                    <li key={plan.id} className="grid gap-3">
                        <p className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">نسخهٔ {faNum(plan.version_no)}</span>
                            <Badge tone={PLAN_STATUS[plan.status]?.tone ?? 'gray'}>{PLAN_STATUS[plan.status]?.label ?? plan.status}</Badge>
                            {plan.published_at && <span className="text-[12px] text-faint">ارسال {faDate(plan.published_at)}</span>}
                        </p>
                        {plan.treatment_summary && <p className="whitespace-pre-line text-[13px]">{plan.treatment_summary}</p>}
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-canvas p-3 text-[13px] sm:grid-cols-4">
                            <div><dt className="text-faint">مراحل فک بالا</dt><dd className="font-medium">{faNum(plan.upper_stages)}</dd></div>
                            <div><dt className="text-faint">مراحل فک پایین</dt><dd className="font-medium">{faNum(plan.lower_stages)}</dd></div>
                            <div><dt className="text-faint">مدت درمان</dt><dd className="font-medium">{plan.duration_weeks ? `${faNum(plan.duration_weeks)} هفته` : '—'}</dd></div>
                            <div><dt className="text-faint">هزینه</dt><dd className="font-medium">{toman(plan.price_rials)}</dd></div>
                        </dl>
                        {plan.installments.length > 0 && (
                            <ul className="grid gap-1 text-[13px]">
                                {plan.installments.map((i, n) => <li key={n} className="flex justify-between"><span>{i.label}{i.due_days !== null && <span className="text-faint"> · {i.due_days ? `${faNum(i.due_days)} روز بعد` : 'هنگام تأیید'}</span>}</span><span>{toman(i.amount_rials)}</span></li>)}
                            </ul>
                        )}
                        {plan.limitations && <p className="text-[13px] text-warn">محدودیت‌ها: {plan.limitations}</p>}
                        {plan.doctor_note && <p className="text-[13px] text-muted">یادداشت لابراتوار: {plan.doctor_note}</p>}
                        <div className="flex flex-wrap gap-2">
                            {plan.has_video && <a href={route('lab.cases.plans.video', { case: caseId, plan: plan.id })} target="_blank" rel="noopener" className="btn-secondary text-[13px]"><Play size={16} />ویدیوی طرح</a>}
                            {plan.animation_url && <a href={plan.animation_url} target="_blank" rel="noreferrer noopener" className="btn-secondary text-[13px]"><Play size={16} />انیمیشن طرح</a>}
                            {plan.status === 'approved' && canDecide && <button type="button" className="btn-ghost text-[13px]" onClick={unapprove}>برداشتن تأیید</button>}
                        </div>
                        <DecisionLog decisions={plan.decisions} />
                        {plan.status === 'published' && <DecisionBar url={route('lab.cases.plans.decide', { case: caseId, plan: plan.id })} allowReject canDecide={canDecide} />}
                    </li>
                ))}
            </ul>
        </Card>
    );
}

function ActionSets({ caseId, sets, types, canDecide }: { caseId: number; sets: ActionSet[]; types: Props['action_types']; canDecide: boolean }) {
    return (
        <Card title="کارهای درمانی">
            <ul className="grid gap-5">
                {sets.map((s) => (
                    <li key={s.id} className="grid gap-3">
                        <p className="flex flex-wrap items-center gap-2"><span className="font-semibold">نسخهٔ {faNum(s.version_no)}</span><Badge tone={PLAN_STATUS[s.status]?.tone ?? 'gray'}>{PLAN_STATUS[s.status]?.label ?? s.status}</Badge></p>
                        {s.note && <p className="text-[13px] text-muted">{s.note}</p>}
                        <ul className="divide-y divide-line rounded-xl border border-line text-[13px]">
                            {s.items.map((i) => (
                                <li key={i.id} className="px-3 py-2">
                                    <span className="font-medium">{typeLabel(types, i.action_type)}</span>
                                    <span className="text-muted"> · مرحلهٔ {faNum(i.stage_from)}{i.stage_to !== i.stage_from && ` تا ${faNum(i.stage_to)}`}{i.teeth.length > 0 && ` · دندان ${i.teeth.map((t) => faNum(t)).join('، ')}`}</span>
                                    {i.doctor_instruction && <span className="block text-[12px] text-faint">{i.doctor_instruction}</span>}
                                </li>
                            ))}
                        </ul>
                        <DecisionLog decisions={s.decisions} />
                        {s.status === 'published' && <DecisionBar url={route('lab.cases.actions.decide', { case: caseId, set: s.id })} allowReject={false} canDecide={canDecide} />}
                    </li>
                ))}
            </ul>
        </Card>
    );
}

function Production({ caseId, production, canDecide, status }: { caseId: number; production: NonNullable<Props['production']>; canDecide: boolean; status: string }) {
    const [dateFor, setDateFor] = useState<Batch | null>(null);
    const [revising, setRevising] = useState(false);
    return (
        <Card title="ساخت و ارسال" actions={production.can_refine && canDecide && status !== 'draft' ? <button type="button" className="btn-secondary text-[13px]" onClick={() => setRevising(true)}><Pencil size={16} />درخواست اصلاح (ریفاینمنت)</button> : undefined}>
            <div className="grid gap-4 text-[13px]">
                {production.batches.length > 0 && (
                    <ul className="divide-y divide-line rounded-xl border border-line">
                        {production.batches.map((b) => (
                            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                                <span><span className="font-medium">{b.label}</span><span className="text-muted"> · مرحلهٔ {faNum(b.stage_from)} تا {faNum(b.stage_to)} · {faNum(b.aligners)} الاینر{b.needed_by && ` · نیاز تا ${faDate(b.needed_by)}`}</span></span>
                                <span className="flex flex-wrap items-center gap-2">
                                    <Badge tone={b.status === 'awaiting_doctor' ? 'warn' : 'gray'}>{BATCH_STATUS[b.status] ?? b.status}</Badge>
                                    {production.awaiting_doctor === b.id && <button type="button" className="btn-primary text-[13px]" onClick={() => post(route('lab.cases.batches.approve', { case: caseId, batch: b.id }))}><Check size={15} />شروع ساخت</button>}
                                    {b.status === 'queued' && <button type="button" className="btn-ghost text-[13px]" onClick={() => setDateFor(b)}>درخواست تاریخ</button>}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
                {production.shipments.length > 0 && (
                    <ul className="divide-y divide-line rounded-xl border border-line">
                        {production.shipments.map((s) => (
                            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                                <span><Package size={15} className="me-1 inline" />{s.batches.join('، ') || 'مرسوله'}<span className="text-muted">{s.carrier && ` · ${s.carrier}`}{s.tracking_code && ` · `}{s.tracking_code && <span className="ltr font-mono">{s.tracking_code}</span>}{s.shipped_at && ` · ${faDate(s.shipped_at)}`}</span></span>
                                <span className="flex items-center gap-2">
                                    <StatusDot tone={s.status === 'delivered' ? 'ok' : 'warn'}>{SHIPMENT_STATUS[s.status] ?? s.status}</StatusDot>
                                    {s.status === 'shipped' && <button type="button" className="btn-secondary text-[13px]" onClick={() => post(route('lab.cases.shipments.delivered', { case: caseId, shipment: s.id }))}><CheckCircle2 size={15} />رسید</button>}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            {dateFor && <DateRequestModal caseId={caseId} batch={dateFor} onClose={() => setDateFor(null)} />}
            {revising && <TextModal title="درخواست اصلاح" label="چه اصلاحی لازم است؟" field="reason" url={route('lab.cases.revise', caseId)} onClose={() => setRevising(false)} />}
        </Card>
    );
}

function DateRequestModal({ caseId, batch, onClose }: { caseId: number; batch: Batch; onClose: () => void }) {
    const errors = (usePage().props.errors ?? {}) as Record<string, string>;
    const [date, setDate] = useState(batch.needed_by ?? '');
    const [note, setNote] = useState('');
    return (
        <Modal open onClose={onClose} title={`تاریخ ساخت ${batch.label}`}>
            <div className="grid gap-4 text-[13px]">
                <Field label="تا چه تاریخی لازم است؟" error={errors.date}><JalaliDateInput value={date} onChange={setDate} /></Field>
                <Field label="توضیح (اختیاری)"><input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
                <button type="button" className="btn-primary w-fit" disabled={!date} onClick={() => post(route('lab.cases.batches.date', { case: caseId, batch: batch.id }), { date, note: note || null }, onClose)}>ارسال درخواست</button>
            </div>
        </Modal>
    );
}

function TextModal({ title, label, field, url, onClose }: { title: string; label: string; field: string; url: string; onClose: () => void }) {
    const errors = (usePage().props.errors ?? {}) as Record<string, string>;
    const [text, setText] = useState('');
    return (
        <Modal open onClose={onClose} title={title}>
            <div className="grid gap-4 text-[13px]">
                <Field label={label} error={errors[field] ?? errors.case}><textarea className="input min-h-24" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
                <button type="button" className="btn-primary w-fit" disabled={!text.trim()} onClick={() => post(url, { [field]: text }, onClose)}>ارسال</button>
            </div>
        </Modal>
    );
}

function Messages({ caseId, messages }: { caseId: number; messages: Props['messages'] }) {
    const [body, setBody] = useState('');
    const [busy, setBusy] = useState(false);
    const send = () => router.post(route('lab.cases.messages', caseId), { body }, { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false), onSuccess: () => setBody('') });
    return (
        <Card title="گفتگو با لابراتوار">
            {messages.length ? (
                <ul className="mb-4 grid gap-3">
                    {messages.map((m) => (
                        <li key={m.id} className={`max-w-[90%] rounded-xl px-3 py-2 text-[13px] ${m.from_doctor ? 'ms-auto bg-brand-50' : 'bg-canvas'}`}>
                            <p className="mb-1 text-[11px] text-faint">{m.author ?? (m.from_doctor ? 'شما' : 'لابراتوار')} · {faDateTime(m.created_at)}{m.kind === 'records_request' && ' · درخواست مدارک'}</p>
                            <p className="whitespace-pre-line">{m.body}</p>
                        </li>
                    ))}
                </ul>
            ) : <p className="mb-4 text-[13px] text-muted">هنوز پیامی رد و بدل نشده است.</p>}
            <div className="grid gap-2">
                <textarea className="input min-h-20" aria-label="پیام برای لابراتوار" maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="پیام برای لابراتوار…" />
                <button type="button" className="btn-primary w-fit" disabled={busy || !body.trim()} onClick={send}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}ارسال پیام</button>
            </div>
        </Card>
    );
}

function Documents({ caseId, draft, documents, requirements }: { caseId: number; draft: boolean; documents: Props['documents']; requirements: Props['requirements'] }) {
    const [kind, setKind] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const upload = async (files: FileList | null) => {
        if (!files?.length) return;
        setBusy(true);
        setError(null);
        try {
            for (const f of Array.from(files)) {
                const q = new URLSearchParams({ name: f.name, ...(kind ? { kind } : {}) });
                await uploadFile(`${route('lab.cases.documents.upload', caseId)}?${q}`, f);
            }
            router.reload();
        } catch (e) {
            setError(e instanceof JsonError ? Object.values(e.errors)[0] ?? e.message : 'ارسال فایل ناموفق بود.');
        } finally {
            setBusy(false);
        }
    };
    const destroy = async (id: number) => {
        if (await ask('این مدرک حذف شود؟')) router.delete(route('lab.cases.documents.destroy', { case: caseId, document: id }), { preserveScroll: true });
    };
    const rejected = documents.some((d) => d.review_status === 'rejected');
    return (
        <Card title="مدارک">
            {requirements.length > 0 && (
                <p className="mb-3 text-[12px] text-muted">لازم: {requirements.filter((r) => r.required).map((r) => r.label).join('، ') || '—'}</p>
            )}
            {documents.length ? (
                <ul className="mb-4 divide-y divide-line text-[13px]">
                    {documents.map((d) => (
                        <li key={d.id} className="flex items-center justify-between gap-2 py-2">
                            <a href={route('lab.cases.documents.show', { case: caseId, document: d.id })} target="_blank" rel="noopener" className="min-w-0 truncate hover:underline">
                                <FileText size={15} className="me-1 inline" />{d.label ? `${d.label} · ` : ''}<span className="ltr">{d.name}</span>
                            </a>
                            <span className="flex shrink-0 items-center gap-1">
                                <StatusDot tone={DOC_REVIEW[d.review_status]?.tone ?? 'idle'}>{DOC_REVIEW[d.review_status]?.label ?? d.review_status}</StatusDot>
                                <a href={route('lab.cases.documents.show', { case: caseId, document: d.id })} download className="btn-ghost min-h-9 min-w-9" aria-label="دانلود"><Download size={15} /></a>
                                {draft && <button type="button" className="btn-ghost min-h-9 min-w-9 text-bad" aria-label="حذف" onClick={() => destroy(d.id)}><Trash2 size={15} /></button>}
                            </span>
                            {d.review_note && <span className="basis-full text-[12px] text-bad">{d.review_note}</span>}
                        </li>
                    ))}
                </ul>
            ) : <EmptyState title="مدرکی فرستاده نشده است." />}
            <div className="grid gap-2">
                {requirements.length > 0 && (
                    <select className="input" aria-label="نوع مدرک" value={kind} onChange={(e) => setKind(e.target.value)}>
                        <option value="">نوع مدرک</option>
                        {requirements.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                    </select>
                )}
                <label className={`btn-secondary w-fit cursor-pointer ${busy ? 'pointer-events-none opacity-60' : ''}`}>
                    {busy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}افزودن فایل (عکس، PDF یا STL)
                    <input type="file" multiple className="sr-only" accept="image/jpeg,image/png,image/webp,application/pdf,.stl" onChange={(e) => upload(e.target.files)} />
                </label>
                {error && <p role="alert" className="text-[12px] text-bad">{error}</p>}
                {!draft && rejected && <button type="button" className="btn-primary w-fit text-[13px]" onClick={() => post(route('lab.cases.records', caseId))}><Check size={15} />مدارک خواسته‌شده فرستاده شد</button>}
            </div>
        </Card>
    );
}

function Billing({ billing, canPay, card }: { billing: NonNullable<Props['billing']>; canPay: boolean; card: Props['card'] }) {
    const [cardFor, setCardFor] = useState<Invoice | null>(null);
    const pending = new Set(billing.pending_targets);
    const action = (node: ReactNode) => (canPay ? node : null);
    return (
        <Card title="صورت‌حساب‌های این پرونده">
            <ul className="grid gap-4 text-[13px]">
                {billing.invoices.map((i) => (
                    <li key={i.id} className="grid gap-2">
                        <p className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{i.title ?? 'صورت‌حساب'}</span>
                            {i.number && <span className="ltr font-mono text-[12px] text-faint">{i.number}</span>}
                            {i.due_rials > 0 ? <Badge tone="warn">مانده {toman(i.due_rials)}</Badge> : <Badge tone="ok">تسویه</Badge>}
                            {pending.has(i.id) && <Badge tone="gray">پرداخت در انتظار تأیید</Badge>}
                        </p>
                        <ul className="grid gap-1">
                            {i.installments.map((n) => (
                                <li key={n.id} className="flex flex-wrap items-center justify-between gap-2">
                                    <span>{n.label} <span className="text-faint">· {faDate(n.due_date)}</span>{n.overdue && <Badge tone="bad">معوق</Badge>}</span>
                                    <span className="flex items-center gap-2">
                                        {toman(n.amount_rials - n.paid_rials)}
                                        {n.paid_rials < n.amount_rials && billing.credit_rials > 0 && action(<button type="button" className="btn-ghost text-[12px]" onClick={() => post(route('lab.installments.credit', n.id))}>از اعتبار</button>)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                        {i.due_rials > 0 && action(
                            <div className="flex flex-wrap gap-2">
                                <button type="button" className="btn-primary text-[13px]" onClick={() => post(route('lab.invoices.pay', i.id))}><Wallet size={15} />پرداخت اینترنتی</button>
                                <button type="button" className="btn-secondary text-[13px]" onClick={() => setCardFor(i)}><CreditCard size={15} />کارت‌به‌کارت</button>
                            </div>,
                        )}
                    </li>
                ))}
            </ul>
            {billing.credit_rials > 0 && <p className="mt-3 text-[12px] text-muted">اعتبار شما نزد لابراتوار: {toman(billing.credit_rials)}</p>}
            {!canPay && <p className="mt-3 text-[12px] text-muted">پرداخت با پزشک یا مدیر مطب است.</p>}
            {cardFor && <CardPayModal invoiceId={cardFor.id} due={cardFor.due_rials} card={card} onClose={() => setCardFor(null)} />}
        </Card>
    );
}
