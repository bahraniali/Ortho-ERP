/**
 * «پروندهٔ درمان» (decisions/0298, 0305; owner's decision 2 of 2026-11-10: «طرح درمان، ترتیب درمان‌های لازم رو در یک
 * پرونده درمان جمع می‌کنه»): the coordinator's one screen (sales.md, ux-reply.md). Each row is a proposed treatment,
 * tooth(s) + treatment + doctor, priced by its treatment's own levels per unit with the insurer's share or why it has
 * none and the patient's part; the patient accepts, puts off («بعداً», with a follow-up day) or declines («رد», with
 * a reason) each row, and «شروع» activates the accepted ones with one instalment plan and one contract.
 *
 * Layout, phone first: the header names the patient, their insurance («نوار بیمه», decisions/0304) and the
 * consultation documents the file's treatments ask for (decisions/0308); then the rows (started, open to edit, put
 * off or declined); a fixed bottom bar holds the totals and ONE primary action that follows the file's state: save
 * the edits → start the accepted rows → issue the contract → book the next visit.
 *
 * The doctor may write the rows (no money is typed here, prices come from the catalogue); reception, who tells the
 * patient the price, records the answers, adds the discount and starts it. A ready-made plan («بستهٔ آماده») only
 * fills rows in. While rows are written the server prices them live (`plans.preview`, nothing saved). In the `setup`
 * build file: opened from the patient page a few times a day.
 *
 * Orthodontics may be a row (decisions/0307): it shows in the order and the total, with «ارتودنسی: X در N قسط، جدا»
 * beside it, and starts with its own instalments. What offers had is here too (Components/plans): a row's extras and
 * the levels offered to the patient, and a discount above the editor's cap waiting for approval.
 */
import { Link, router, useForm } from '@inertiajs/react';
import { useEffect, useState, type ReactNode } from 'react';
import GeneratedDocument from '@/Components/rare/GeneratedDocument';
import JalaliDateInput from '@/Components/JalaliDateInput';
import MoneyInput from '@/Components/MoneyInput';
import PlanTerms, { type Terms } from '@/Components/PlanTerms';
import PaymentChoice, { initialPayment, type PaymentOption, type PaymentRule, type PaymentValue } from '@/Components/plans/PaymentChoice';
import ProposalCard, { type Proposal } from '@/Components/plans/ProposalCard';
import ToothPicker from '@/Components/clinical/ToothPicker';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, NumberInput, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ChartPatient } from '@/lib/chartPatient';
import { faDate, faNum, money, toPersianDigits } from '@/lib/format';
import { todayIso } from '@/lib/jalali';
import { postJson } from '@/lib/http';
import { Ban, CalendarClock, Check, ChevronRight, FileText, Play, Plus, Tooth, Trash2, Undo } from '@/lib/icons';
import { parseTeeth, quantityOf, UNIT_LABELS, type PriceUnit } from '@/lib/priceUnits';
import DiscountWait from '@/Components/plans/DiscountWait';
import PeriodicLines, { periodicText, type PeriodicLine } from '@/Components/plans/PeriodicLines';
import RowOptions, { type RowOption } from '@/Components/plans/RowOptions';

interface PlanService { id: number; code: string; name: string; kind: 'general' | 'periodic'; extras: Array<{ key: string; label: string; amount: number }>; levels: Array<{ key: string; label: string; amount: number; unit: PriceUnit }>; default_level: string | null; base: number; unit: PriceUnit; needs_teeth: boolean }
/** fileRows.ts `RowState`: the desk's decision on a row, or once started its treatment's status. */
type RowState = 'proposed' | 'accepted' | 'later' | 'declined' | 'active' | 'completed' | 'stopped';
interface PlanRow {
    id: number;
    service_id: number;
    service: string;
    clinician_id: number | null;
    clinician: string | null;
    teeth: number[];
    level: string | null;
    level_label: string | null;
    /** `periodic`: orthodontics, its own bundle and money once started (decisions/0307). */
    kind: 'general' | 'periodic';
    levels: string[];
    options: RowOption[];
    extras: Array<{ key: string; qty: number }>;
    chosen_in_app_at: string | null;
    quantity: number;
    unit: PriceUnit;
    unit_price: number;
    /** «۳ دندان × …»; empty for one «کل درمان». */
    quantity_label: string;
    amount: number;
    insurance_share: number;
    insurer: string | null;
    /** Why the insurer pays nothing, or what limits it; null when nothing to say. */
    insurance_note: string | null;
    needs_approval: boolean;
    insurance_choice: boolean;
    insurance: 'with' | 'without' | null;
    patient_share: number;
    treatment_id: number | null;
    state: RowState;
    follow_up_on: string | null;
    decline_reason: string | null;
    state_note: string | null;
    waits: string[];
}
/** An orthodontic row's level terms, the start form's first values (decisions/0307). */
interface ServerTerms { down_percent: number | null; down_payment: number; count: number; every_months: number }
interface Props {
    patient: { id: number; name: string; file_no: number | null };
    plan: { id: number; title: string | null; status: string; opened_on: string; discount: number; discount_reason: string | null; written_by: string | null; discount_awaiting: boolean } | null;
    rows: PlanRow[];
    totals: { amount: number; insurance: number; patient: number; discount: number; payable: number; doctor: number };
    payment_plans: Array<{ id: number; title: string; total: number; status: string; installments: number }>;
    contracts: Array<{ id: number; title: string; taken_on: string | null }>;
    services: PlanService[];
    clinicians: Array<{ id: number; name: string }>;
    templates: Array<{ id: number; name: string; service_ids: number[] }>;
    can: { edit: boolean; discount: boolean; start: boolean; approve_discount: boolean };
    /** «ارتودنسی: X در N قسط، جدا» (decisions/0307). */
    periodic: PeriodicLine[];
    /** What «شروع» activates now: the accepted rows, else every proposed one (fileRows.ts `rowsToActivate`); `payable` is the general rows', each orthodontic row starts with its own terms. */
    activation: { row_ids: number[]; patient: number; discount: number; payable: number; periodic: Array<{ row_id: number; service: string; patient: number; terms: ServerTerms | null }> };
    reasons: Array<{ code: string; label: string }>;
    others: Array<{ id: number; title: string | null; opened_on: string; status: string }>;
    /** By service then level ('' without levels): the insurer to choose about before a row is saved (decisions/0299). */
    insurance_choices: Record<number, Record<string, string>>;
    insurance: InsuranceBarData;
    documents: Array<{ kind: string; label: string; has: boolean }>;
    /** «ارائهٔ طرح» (decisions/0306): the file's current proposal, the ready payment options and the policy's limits. */
    proposal: Proposal | null;
    payment_options: PaymentOption[];
    payment_rule: PaymentRule;
    /** The file's contract part still to sign (one contract per file; a later part is its annex), or null. */
    contract_due: { treatment_id: number; annex: boolean } | null;
}
/** «نوار بیمه» (plans.ts `InsuranceBar`). */
interface InsuranceBarData {
    policies: Array<{ insurer_id: number; insurer: string; valid_until: string | null; valid: boolean; limits: Array<{ service: string; limit: number; used: number }> }>;
    insurers: Array<{ id: number; name: string }>;
    can_add: boolean;
}
/** The live preview (plans.ts `previewPlan`): rows with the index of the draft they price (-1 for a row kept as it is). */
interface Preview { rows: Array<PlanRow & { index: number }>; totals: Props['totals'] }

/** A row being edited: what the server keeps, plus the teeth as typed; `quantity` only where the teeth do not give it. */
interface Draft { key: string; id: number | null; service_id: number | null; clinician_id: number | null; teeth: number[]; level: string | null; quantity: number | null; insurance: 'with' | 'without' | null; levels: string[]; extras: Array<{ key: string; qty: number }> }

/** What a saved open row offers: «پذیرفت» / «برگشت به پیشنهاد» at once, «بعداً» and «رد» through a short form. */
interface RowActions { onState: (row: PlanRow, state: 'proposed' | 'accepted') => void; onAsk: (row: PlanRow, state: 'later' | 'declined') => void }

const STATE: Record<RowState, { label: string; tone: 'brand' | 'ok' | 'idle' | 'warn' | 'bad' }> = {
    proposed: { label: 'پیشنهادی', tone: 'warn' },
    accepted: { label: 'پذیرفته', tone: 'brand' },
    later: { label: 'بعداً', tone: 'idle' },
    declined: { label: 'رد', tone: 'bad' },
    active: { label: 'شروع‌شده', tone: 'brand' },
    completed: { label: 'تمام‌شده', tone: 'ok' },
    stopped: { label: 'متوقف', tone: 'idle' },
};
/** Rows the save edits and «شروع» takes: those the patient has not put off or declined. */
const isOpen = (s: RowState) => s === 'proposed' || s === 'accepted';

const teethText = (teeth: number[]) => toPersianDigits(teeth.join('، '));
const draftOf = (r: PlanRow): Draft => ({ key: `r${r.id}`, id: r.id, service_id: r.service_id, clinician_id: r.clinician_id, teeth: r.teeth, level: r.level, quantity: r.quantity, insurance: r.insurance, levels: r.levels.filter((k) => k !== r.level), extras: r.extras });

/**
 * The server's prices for the rows as they are being written (decisions/0304), asked 300 ms after the last change and
 * only while the form differs from what was saved; null while waiting or when the server could not price them.
 */
function useLivePreview(patientId: number, data: { rows: Draft[]; discount: number }, dirty: boolean): Preview | null {
    const [preview, setPreview] = useState<Preview | null>(null);
    useEffect(() => {
        setPreview(null);
        if (!dirty) return;
        let stale = false;
        const timer = setTimeout(() => {
            postJson<Preview>(route('plans.preview', patientId), data).then((p) => !stale && setPreview(p), () => undefined);
        }, 300);
        return () => {
            stale = true;
            clearTimeout(timer);
        };
    }, [patientId, data, dirty]);
    return preview;
}

export default function PlanShow(props: Props) {
    const { patient, plan, rows, totals, services, clinicians, templates, can } = props;
    const started = rows.filter((r) => r.treatment_id);
    const open = rows.filter((r) => !r.treatment_id && isOpen(r.state));
    const kept = rows.filter((r) => !r.treatment_id && !isOpen(r.state));
    const form = useForm({ rows: open.map(draftOf), discount: plan?.discount ?? 0, discount_reason: plan?.discount_reason ?? '' });
    const dirty = form.isDirty;
    const errors = form.errors as Record<string, string>;
    const setRow = (key: string, patch: Partial<Draft>) => form.setData('rows', form.data.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    const lastDoctor = form.data.rows.at(-1)?.clinician_id ?? (clinicians.length === 1 ? clinicians[0].id : null);
    const add = (serviceIds: Array<number | null>) => form.setData('rows', [...form.data.rows, ...serviceIds.map((id, n) => ({ key: `n${Date.now()}${n}`, id: null, service_id: id, clinician_id: lastDoctor, teeth: [], level: null, quantity: null, insurance: null, levels: [], extras: [] }))]);
    const preview = useLivePreview(patient.id, form.data, dirty);
    /** What a row shows: the saved row, or while editing the server's live price for the draft at that place. */
    const shownFor = (d: Draft, n: number) => (dirty ? preview?.rows.find((r) => r.index === n) ?? null : open.find((r) => r.id === d.id) ?? null);
    const save = () => form.put(route('plans.update', patient.id), { preserveScroll: true, preserveState: 'errors' });
    const [picking, setPicking] = useState<string | null>(null);
    const [issuing, setIssuing] = useState(false);
    const [starting, setStarting] = useState(false);
    const [deciding, setDeciding] = useState<{ row: PlanRow; state: 'later' | 'declined' } | null>(null);
    const leadTreatment = props.contract_due?.treatment_id ?? started[0]?.treatment_id ?? null;
    const pickingRow = form.data.rows.find((r) => r.key === picking);
    const setState = (row: PlanRow, state: 'proposed' | 'accepted') => {
        if (plan) router.post(route('plans.row_state', [plan.id, row.id]), { state }, { preserveScroll: true });
    };
    // Answers are recorded on saved rows only, so a half-written row never changes state under the editor.
    const actions: RowActions | null = plan && can.edit && !dirty ? { onState: setState, onAsk: (row, state) => setDeciding({ row, state }) } : null;
    const primary = primaryAction({ props, dirty, canSave: !form.processing && !form.data.rows.some((r) => !r.service_id), save, start: () => setStarting(true), issue: () => setIssuing(true), started });
    return (
        <ChartPatient patientId={patient.id}>
            <AppLayout title="پروندهٔ درمان">
                <PageHeader
                    title={<span className="flex flex-wrap items-center gap-2">پروندهٔ درمان {plan && plan.status !== 'open' && <Badge tone="gray">بسته</Badge>}</span>}
                    subtitle={<>{patient.name}{patient.file_no ? ` · پروندهٔ ${faNum(patient.file_no)}` : ''}{plan?.written_by && ` · نوشتهٔ ${plan.written_by}`}</>}
                    actions={<Link href={route('patients.show', patient.id)} className="btn-ghost"><ChevronRight size={18} />پرونده</Link>}
                />
                <div className="grid gap-5 pb-28 lg:grid-cols-3">
                    <div className="grid content-start gap-5 lg:col-span-2">
                        <InsuranceBar patientId={patient.id} bar={props.insurance} />
                        {props.documents.length > 0 && <DocumentsBar documents={props.documents} />}
                        {started.length > 0 && (
                            <Card title="شروع‌شده" padded={false}>
                                <ul className="divide-y divide-line">{started.map((r) => <StartedRow key={r.id} row={r} patientId={patient.id} />)}</ul>
                            </Card>
                        )}
                        <Card title="درمان‌های پیشنهادی" padded={false}
                            actions={can.edit && templates.length > 0 && (
                                <select className="input min-h-9 w-auto text-[13px]" aria-label="بستهٔ آماده" value="" onChange={(e) => { const t = templates.find((x) => x.id === Number(e.target.value)); if (t) add(t.service_ids); }}>
                                    <option value="">از بستهٔ آماده…</option>
                                    {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                                </select>
                            )}>
                            {form.data.rows.length === 0 && <EmptyState title="ردیفی ندارد.">هر ردیف یک درمان است با دندان‌ها و پزشکش؛ قیمت هر ردیف از سطح همان درمان می‌آید.</EmptyState>}
                            <ol className="divide-y divide-line">
                                {form.data.rows.map((d, n) => (
                                    <RowEditor key={d.key} n={n} draft={d} saved={open.find((r) => r.id === d.id) ?? null} shown={shownFor(d, n)} services={services} clinicians={clinicians} errors={errors} readOnly={!can.edit} choices={props.insurance_choices ?? {}} actions={actions}
                                        onChange={(p) => setRow(d.key, p)} onRemove={() => form.setData('rows', form.data.rows.filter((r) => r.key !== d.key))} onArch={() => setPicking(d.key)} />
                                ))}
                            </ol>
                            {can.edit && (
                                <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 sm:px-5">
                                    <button type="button" className="btn-secondary" onClick={() => add([null])}><Plus size={16} />ردیف تازه</button>
                                    {dirty && open.length > 0 && <span className="text-[12px] text-muted">پذیرش، «بعداً» و «رد» پس از ذخیره.</span>}
                                </div>
                            )}
                        </Card>
                        {plan?.discount_awaiting && <DiscountWait planId={plan.id} canApprove={props.can.approve_discount} />}
                        {kept.length > 0 && (
                            <Card title="بعداً و ردشده" padded={false}>
                                <ul className="divide-y divide-line">{kept.map((r) => <KeptRow key={r.id} row={r} onBack={actions ? () => setState(r, 'proposed') : null} />)}</ul>
                            </Card>
                        )}
                        {can.edit && can.discount && (
                            <Card>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <Field label="تخفیف کل پرونده" error={errors.discount} hint="از سهم بیمار کم می‌شود، نه از قیمت هر درمان؛ یک بار داده می‌شود؛ ارتودنسی جداست. بیشتر از سقف شما منتظر تأیید می‌ماند."><MoneyInput value={form.data.discount} onChange={(v) => form.setData('discount', v)} /></Field>
                                    <Field label="دلیل تخفیف" error={errors.discount_reason}><input className="input" value={form.data.discount_reason} maxLength={200} onChange={(e) => form.setData('discount_reason', e.target.value)} /></Field>
                                </div>
                            </Card>
                        )}
                        {!can.discount && form.data.discount > 0 && <p className="text-[13px]">تخفیف پرونده: {money(form.data.discount)}</p>}
                    </div>
                    <div className="grid content-start gap-5">
                        {plan && <ProposalCard planId={plan.id} proposal={props.proposal} canPropose={can.edit && plan.status === 'open' && open.length > 0} dirty={dirty} />}
                        {plan && <MoneyCard plans={props.payment_plans} contracts={props.contracts} leadTreatment={leadTreatment} />}
                        {props.others.length > 0 && (
                            <Card title="پرونده‌های دیگر" padded={false}>
                                <ul className="divide-y divide-line text-[13px]">
                                    {props.others.map((o) => <li key={o.id}><Link className="flex min-h-11 items-center px-5 hover:bg-canvas" href={`${route('plans.show', patient.id)}?plan=${o.id}`}>{o.title || `از ${faDate(o.opened_on)}`}{o.status !== 'open' && ' · بسته'}</Link></li>)}
                                </ul>
                            </Card>
                        )}
                    </div>
                </div>
                <BottomBar totals={dirty && preview ? preview.totals : totals} stale={dirty && !preview} primary={primary} periodic={dirty ? [] : props.periodic} errors={Object.entries(errors).filter(([k]) => k === 'rows' || k === 'plan').map(([, m]) => m)} />
                {starting && plan && <StartSheet planId={plan.id} rows={rows.filter((r) => props.activation.row_ids.includes(r.id))} activation={props.activation} options={props.payment_options} rule={props.payment_rule} onClose={() => setStarting(false)} />}
                {deciding && plan && <DecideRow planId={plan.id} row={deciding.row} state={deciding.state} reasons={props.reasons} onClose={() => setDeciding(null)} />}
                {/* After the signature the whole page reloads, so «منتظر قرارداد» and the next step follow at once (decisions/0299). */}
                {issuing && leadTreatment && <GeneratedDocument patientId={patient.id} reissue={null} preset={{ code: 'treatment_contract', source_id: leadTreatment }} onClose={() => { setIssuing(false); router.reload(); }} />}
                {pickingRow && (
                    <Modal open onClose={() => setPicking(null)} title="دندان‌های این ردیف">
                        <div className="grid gap-4">
                            <ToothPicker label="دندان‌های ردیف" value={pickingRow.teeth} onChange={(v) => setRow(pickingRow.key, { teeth: v })} />
                            <button type="button" className="btn-primary" onClick={() => setPicking(null)}>تأیید</button>
                        </div>
                    </Modal>
                )}
            </AppLayout>
        </ChartPatient>
    );
}

/** The bottom bar's one action: a button, or a link to the next visit's treatment. */
type Primary = { label: string; icon?: ReactNode; onClick?: () => void; href?: string; disabled?: boolean } | null;

/**
 * The file's ONE primary action by its state (ux-reply.md «یک دکمهٔ اصلی که با وضعیت عوض می‌شود»): unsaved edits →
 * «ذخیرهٔ پرونده»; rows to activate → «شروع …» (the accepted ones, or every proposed one: «پذیرش و شروع»); started
 * rows without their contract → «صدور قرارداد»; else the next started row's visit. Pure.
 */
function primaryAction(a: { props: Props; dirty: boolean; canSave: boolean; save: () => void; start: () => void; issue: () => void; started: PlanRow[] }): Primary {
    const { props } = a;
    if (props.can.edit && a.dirty) return { label: 'ذخیرهٔ پرونده', onClick: a.save, disabled: !a.canSave };
    if (props.can.start && props.activation.row_ids.length) {
        const n = faNum(props.activation.row_ids.length);
        const accepted = props.rows.some((r) => r.state === 'accepted');
        return { label: accepted ? `شروع ${n} درمان پذیرفته` : `پذیرش و شروع ${n} درمان`, icon: <Play size={16} />, onClick: a.start };
    }
    if (props.plan?.status !== 'open') return null;
    if (props.contract_due) return { label: props.contract_due.annex ? 'صدور الحاقیهٔ قرارداد' : 'صدور قرارداد طرح', icon: <FileText size={16} />, onClick: a.issue };
    const next = a.started.find((r) => r.state === 'active' && !r.waits.length) ?? a.started.find((r) => r.state === 'active');
    if (next) return { label: `نوبت ${next.service}${next.teeth.length ? ` (${teethText(next.teeth)})` : ''}`, href: `${route('patients.show', props.patient.id)}?tab=t${next.treatment_id}` };
    return null;
}

/**
 * The fixed bottom bar (sales.md «نوار ثابت جمع»): the file's total, the insurers' part, the discount and what is
 * payable, always in sight on a phone, beside the one primary action.
 */
function BottomBar({ totals, stale, primary, periodic, errors }: { totals: Props['totals']; stale: boolean; primary: Primary; periodic: PeriodicLine[]; errors: string[] }) {
    const item = (label: string, v: number, strong = false) => (
        <div className="grid"><dt className="text-[12px] text-muted">{label}</dt><dd className={strong ? 'font-semibold' : ''}>{money(v)}</dd></div>
    );
    return (
        <div role="region" aria-label="جمع پرونده" className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t border-line bg-surface/95 px-4 py-2 shadow-float backdrop-blur lg:bottom-0 lg:right-60 print:hidden">
            {errors.map((m) => <p key={m} className="pb-1 text-[13px] text-bad" role="alert">{m}</p>)}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <dl className="flex flex-1 flex-wrap gap-x-5 gap-y-1 text-[13px]">
                    {item('جمع', totals.amount)}
                    {totals.insurance > 0 && item('سهم بیمه', totals.insurance)}
                    {totals.discount > 0 && item('تخفیف', totals.discount)}
                    {item('قابل پرداخت', totals.payable, true)}
                </dl>
                {stale && <span className="text-[12px] text-warn">در حال حساب‌کردن…</span>}
                <PeriodicLines lines={periodic} />
                {primary && (primary.href
                    ? <Link href={primary.href} className="btn-primary min-h-11">{primary.label}</Link>
                    : <button type="button" className="btn-primary min-h-11" disabled={primary.disabled} onClick={primary.onClick}>{primary.icon}{primary.label}</button>)}
            </div>
        </div>
    );
}

/** The consultation documents the file's treatments ask for (decisions/0308): each kind, on the record or not. */
function DocumentsBar({ documents }: { documents: Props['documents'] }) {
    return (
        <section className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3 text-[13px]" aria-label="مدارک مشاوره">
            <span className="font-medium">مدارک:</span>
            {documents.map((d) => <Badge key={d.kind} tone={d.has ? 'ok' : 'warn'}>{d.label}: {d.has ? 'دارد' : 'ندارد'}</Badge>)}
        </section>
    );
}

/** One row being written: treatment, doctor, teeth, level and, when the insurer's tariff is lower, with or without it. */
function RowEditor({ n, draft, saved, shown, services, clinicians, errors, readOnly, choices, actions, onChange, onRemove, onArch }: {
    n: number;
    choices: Props['insurance_choices'];
    draft: Draft;
    /** The row as saved (its state); null for a row not saved yet. */
    saved: PlanRow | null;
    shown: PlanRow | null;
    services: PlanService[];
    clinicians: Props['clinicians'];
    errors: Record<string, string>;
    readOnly: boolean;
    actions: RowActions | null;
    onChange: (p: Partial<Draft>) => void;
    onRemove: () => void;
    onArch: () => void;
}) {
    const service = services.find((s) => s.id === draft.service_id);
    const [typed, setTyped] = useState(teethText(draft.teeth));
    const e = (f: string) => errors[`rows.${n}.${f}`];
    const level = service?.levels.find((l) => l.key === (draft.level ?? service.default_level));
    // «تعداد × فی» (decisions/0304): the server's price when it has one, else the same rule here while it answers.
    const unit = (service?.levels.length ? level?.unit : service?.unit) ?? 'treatment';
    const quantity = draft.teeth.length || unit === 'treatment' ? quantityOf(unit, draft.teeth) : draft.quantity ?? 1;
    const price = shown?.amount ?? (level?.amount ?? service?.base ?? 0) * quantity;
    // The units are asked only where the teeth do not give them (per arch, or per tooth without teeth named).
    const asksQuantity = unit !== 'treatment' && !draft.teeth.length;
    // The patient's choice with or without insurance is asked as the row is written, not only after a save (decisions/0299).
    const insurer = shown?.insurance_choice ? shown.insurer : service ? choices[service.id]?.[level?.key ?? ''] ?? null : null;
    return (
        <li className="grid gap-3 px-4 py-4 sm:px-5" aria-label={`ردیف ${faNum(n + 1)}`}>
            <div className="flex items-center gap-2">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-canvas text-[12px] font-semibold">{faNum(n + 1)}</span>
                <span className="min-w-0 flex-1 font-medium">{service?.name ?? 'درمان را انتخاب کنید'}{service?.kind === 'periodic' && <span className="ms-2 text-[12px] font-normal text-muted">اقساط و قرارداد جدا</span>}</span>
                {saved && <StatusDot tone={STATE[saved.state].tone}>{STATE[saved.state].label}</StatusDot>}
                {service && <span className="text-[13px]">{money(price)}</span>}
                {/* Removing is for a row written by mistake; a patient's «نه» is «رد», kept (decisions/0305). */}
                {!readOnly && <button type="button" className="btn-ghost min-h-9 px-2" aria-label={`برداشتن ردیف ${faNum(n + 1)}`} title="برای ردیف اشتباه؛ اگر بیمار نمی‌خواهد «رد» بزنید." onClick={onRemove}><Trash2 size={16} /></button>}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="درمان" error={e('service_id')}>
                    <select className="input" disabled={readOnly} value={draft.service_id ?? ''} onChange={(x) => onChange({ service_id: x.target.value ? Number(x.target.value) : null, level: null, insurance: null, levels: [], extras: [] })}>
                        <option value="">انتخاب کنید</option>
                        {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                </Field>
                <Field label="پزشک" error={e('clinician_id')}>
                    <select className="input" disabled={readOnly} value={draft.clinician_id ?? ''} onChange={(x) => onChange({ clinician_id: x.target.value ? Number(x.target.value) : null })}>
                        <option value="">بعداً</option>
                        {clinicians.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                </Field>
                <Field label="دندان‌ها" error={e('teeth')} hint={service?.needs_teeth ? 'این درمان دندان می‌خواهد.' : undefined}>
                    <span className="flex gap-2">
                        <input className="input" inputMode="numeric" disabled={readOnly} value={typed} placeholder="مثلاً ۱۴" onChange={(x) => { setTyped(x.target.value); onChange({ teeth: parseTeeth(x.target.value) }); }} onBlur={() => setTyped(teethText(draft.teeth))} />
                        {!readOnly && <button type="button" className="btn-secondary min-h-11 px-3" aria-label="انتخاب روی قوس" onClick={onArch}><Tooth size={18} /></button>}
                    </span>
                </Field>
                {service && service.levels.length > 1 && (
                    <Field label="سطح" error={e('level')}>
                        <select className="input" disabled={readOnly} value={draft.level ?? service.default_level ?? ''} onChange={(x) => onChange({ level: x.target.value })}>
                            {service.levels.map((l) => <option key={l.key} value={l.key}>{l.label} · {money(l.amount)}{l.unit !== 'treatment' ? ` ${UNIT_LABELS[l.unit]}` : ''}</option>)}
                        </select>
                    </Field>
                )}
                {asksQuantity && (
                    <Field label={unit === 'arch' ? 'تعداد فک' : 'تعداد دندان'} error={e('quantity')} hint={`قیمت ${UNIT_LABELS[unit]} است.`}>
                        <NumberInput className="input" disabled={readOnly} value={draft.quantity ?? 1} onChange={(x) => onChange({ quantity: Math.max(1, Math.min(unit === 'arch' ? 2 : 32, Number(x.target.value) || 1)) })} />
                    </Field>
                )}
            </div>
            {insurer && !readOnly && (
                <Field label="بیمه" error={e('insurance')} hint="قیمت این ردیف از تعرفهٔ بیمه بیشتر است؛ بیمار انتخاب می‌کند.">
                    <ChoiceCards size="sm" columns={2} value={draft.insurance ?? ''} onChange={(v) => onChange({ insurance: (v || null) as Draft['insurance'] })}
                        options={[{ value: 'with', label: `با بیمهٔ ${insurer}` }, { value: 'without', label: 'بدون بیمه' }]} />
                </Field>
            )}
            {service && <RowOptions levels={service.levels} extras={service.extras} draft={{ level: draft.level ?? service.default_level, levels: draft.levels, extras: draft.extras }} options={shown?.options ?? []} chosenInApp={saved?.chosen_in_app_at ?? null} readOnly={readOnly} errors={{ levels: e('levels'), extras: e('extras') }} onChange={onChange} />}
            {shown && <RowMoney row={shown} />}
            {saved && actions && (
                <div className="flex flex-wrap gap-2">
                    {saved.state === 'accepted'
                        ? <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => actions.onState(saved, 'proposed')}><Undo size={14} />برگشت به پیشنهاد</button>
                        : <button type="button" className="btn-secondary min-h-9 text-[13px]" onClick={() => actions.onState(saved, 'accepted')}><Check size={14} />پذیرفت</button>}
                    <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => actions.onAsk(saved, 'later')}><CalendarClock size={14} />بعداً</button>
                    <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={() => actions.onAsk(saved, 'declined')}><Ban size={14} />رد</button>
                </div>
            )}
        </li>
    );
}

/**
 * A row's money and what it waits for: «تعداد × فی», the insurer's share or, when it is zero, why (decisions/0304), the
 * patient's part and the insurer's approval before treatment.
 */
function RowMoney({ row }: { row: PlanRow }) {
    return (
        <div className="grid gap-1 text-[12px] text-muted">
            <p className="flex flex-wrap gap-x-4 gap-y-1">
                {row.quantity_label && <span>{row.quantity_label} = {money(row.amount)}</span>}
                {row.insurance_share > 0 && <span>سهم {row.insurer}: {money(row.insurance_share)}</span>}
                <span>سهم بیمار: <span className="font-medium text-ink">{money(row.patient_share)}</span></span>
                {row.needs_approval && <Badge tone="warn">نیاز به تأیید بیمه</Badge>}
                {row.waits.map((w) => <span key={w} className="text-warn">{w}</span>)}
            </p>
            {row.insurance_note && <p className={row.insurance_share > 0 ? 'text-warn' : ''}>بیمه: {row.insurance_note}</p>}
        </div>
    );
}

/** A row put off or declined: kept with its day or reason (never deleted, decisions/0305), and «برگشت به پیشنهاد». */
function KeptRow({ row, onBack }: { row: PlanRow; onBack: (() => void) | null }) {
    return (
        <li className="grid gap-1 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 font-medium">{row.service}{row.teeth.length > 0 && ` · ${teethText(row.teeth)}`}</span>
                <StatusDot tone={STATE[row.state].tone}>{STATE[row.state].label}</StatusDot>
                {onBack && <button type="button" className="btn-ghost min-h-9 px-2 text-[13px]" onClick={onBack}><Undo size={14} />برگشت به پیشنهاد</button>}
            </div>
            <p className="text-[12px] text-muted">
                {money(row.amount)}
                {row.follow_up_on && ` · پیگیری ${faDate(row.follow_up_on)}`}
                {row.decline_reason && ` · ${row.decline_reason}`}
                {row.state_note && ` · ${row.state_note}`}
            </p>
        </li>
    );
}

/** «بعداً» with its follow-up day, or «رد» with a reason from the clinic's list (and a note for «سایر»). */
function DecideRow({ planId, row, state, reasons, onClose }: { planId: number; row: PlanRow; state: 'later' | 'declined'; reasons: Props['reasons']; onClose: () => void }) {
    const form = useForm({ state, follow_up_on: '', reason: '', note: '' });
    const send = () => form.post(route('plans.row_state', [planId, row.id]), { preserveScroll: true, onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title={`${state === 'later' ? 'بعداً' : 'رد'}: ${row.service}`}>
            <div className="grid gap-3">
                {state === 'later'
                    ? <Field label="روز پیگیری" error={form.errors.follow_up_on} hint="همان روز یک کار تماس برای پذیرش ساخته می‌شود."><JalaliDateInput value={form.data.follow_up_on} onChange={(v) => form.setData('follow_up_on', v)} /></Field>
                    : (
                        <Field label="دلیل" error={form.errors.reason}>
                            <select className="input" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)}>
                                <option value="">انتخاب کنید</option>
                                {reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                            </select>
                        </Field>
                    )}
                <Field label="توضیح (اختیاری)" error={form.errors.note}><input className="input" value={form.data.note} maxLength={200} onChange={(e) => form.setData('note', e.target.value)} /></Field>
                {state === 'declined' && <p className="text-[12px] text-muted">ردیف ردشده پاک نمی‌شود و در پرونده می‌ماند.</p>}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={send}>ثبت</button>
                </div>
            </div>
        </Modal>
    );
}

/**
 * «نوار بیمه» (decisions/0304, sales.md): the patient's policies, each with whether it applies today and what is left
 * of its yearly limits for this plan's treatments; without one, «ندارد» and «افزودن بیمه» here, so the coordinator
 * never quotes a full price only because nobody asked about insurance.
 */
function InsuranceBar({ patientId, bar }: { patientId: number; bar: InsuranceBarData }) {
    const [adding, setAdding] = useState(false);
    return (
        <section className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3 text-[13px]" aria-label="بیمه">
            <span className="font-medium">بیمه:</span>
            {bar.policies.length === 0 && <span className="text-muted">ندارد</span>}
            {bar.policies.map((p) => (
                <span key={p.insurer_id} className="flex flex-wrap items-center gap-x-2">
                    <span className={p.valid ? 'font-medium' : 'text-muted'}>{p.insurer}</span>
                    {p.valid_until && <span className="text-muted">اعتبار تا {faDate(p.valid_until)}</span>}
                    {!p.valid && <Badge tone="warn">معتبر نیست</Badge>}
                    {p.limits.map((l) => <span key={l.service} className="text-muted">{l.service}: {faNum(Math.max(0, l.limit - l.used))} از {faNum(l.limit)} بار امسال مانده</span>)}
                </span>
            ))}
            {bar.can_add && <button type="button" className="btn-ghost ms-auto min-h-9 px-2" onClick={() => setAdding(true)}><Plus size={14} />افزودن بیمه</button>}
            {adding && <AddPolicy patientId={patientId} insurers={bar.insurers} onClose={() => setAdding(false)} />}
        </section>
    );
}

/** One policy for the patient, saved at once on the record (`patients.insurance`, audited there); the plan reloads. */
function AddPolicy({ patientId, insurers, onClose }: { patientId: number; insurers: InsuranceBarData['insurers']; onClose: () => void }) {
    const form = useForm({ insurer_id: insurers[0]?.id ?? 0, policy_no: '', valid_until: '' });
    const save = () => form.put(route('patients.insurance', patientId), { preserveScroll: true, onSuccess: onClose });
    return (
        <Modal open onClose={onClose} title="افزودن بیمهٔ بیمار">
            <div className="grid gap-3">
                <Field label="بیمه" error={form.errors.insurer_id}>
                    <select className="input" value={form.data.insurer_id} onChange={(e) => form.setData('insurer_id', Number(e.target.value))}>
                        {insurers.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                </Field>
                <Field label="شمارهٔ بیمه‌نامه (اختیاری)" error={form.errors.policy_no}><input className="input" value={form.data.policy_no} maxLength={40} onChange={(e) => form.setData('policy_no', e.target.value)} /></Field>
                <Field label="اعتبار تا (اختیاری)" error={form.errors.valid_until}><JalaliDateInput optional value={form.data.valid_until} onChange={(v) => form.setData('valid_until', v)} /></Field>
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing || !form.data.insurer_id} onClick={save}>ذخیره</button>
                </div>
            </div>
        </Modal>
    );
}

/** A started row: read-only, opens its treatment in the file. */
function StartedRow({ row, patientId }: { row: PlanRow; patientId: number }) {
    return (
        <li className="grid gap-1 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center gap-2">
                <Link href={`${route('patients.show', patientId)}?tab=t${row.treatment_id}`} className="min-w-0 flex-1 font-medium hover:text-brand-700">
                    {row.service}{row.teeth.length > 0 && ` · ${teethText(row.teeth)}`}
                </Link>
                <StatusDot tone={STATE[row.state].tone}>{STATE[row.state].label}</StatusDot>
            </div>
            <p className="text-[12px] text-muted">{row.clinician ?? 'پزشک تعیین نشده'}{row.level_label && ` · ${row.level_label}`} · {money(row.amount)}</p>
            <RowMoney row={row} />
        </li>
    );
}

/**
 * «شروع»: the rows the activation takes (the accepted ones, or all proposed), each in its order, with one instalment
 * plan for them; once per tap (request key). The payable is the server's: their parts less what is left of the discount.
 */
function StartSheet({ planId, rows, activation, options, rule, onClose }: { planId: number; rows: PlanRow[]; activation: Props['activation']; options: PaymentOption[]; rule: PaymentRule; onClose: () => void }) {
    const payable = activation.payable;
    // Orthodontics starts with its own instalments, from its level's terms (decisions/0307); at most one per file.
    const ortho = activation.periodic[0] ?? null;
    const termsOf = (t: ServerTerms | null): Terms => (t ? { ...t, split: 'count', installment_amount: 0, percent: 10, first_due_on: todayIso() } : { down_payment: 0, down_percent: 20, split: 'count', count: 3, every_months: 1, installment_amount: 0, percent: 10, first_due_on: todayIso() });
    // The clinic's file-level terms (decisions/0306), not the first row's or a fixed 20% / three instalments.
    const start = useForm<{ record_plan: boolean; payment: PaymentValue; periodic_plan: Terms; request_key: string }>({
        record_plan: payable > 0 || (ortho?.patient ?? 0) > 0,
        payment: initialPayment(options, rule),
        periodic_plan: termsOf(ortho?.terms ?? null),
        request_key: crypto.randomUUID(),
    });
    const periodicErrors = Object.fromEntries(Object.entries(start.errors as Record<string, string>).filter(([k]) => k.startsWith('periodic_plan.')).map(([k, m]) => [k.slice(14), m]));
    const errors = start.errors as Record<string, string>;
    const planErrors = Object.fromEntries(Object.entries(errors).filter(([k]) => k.startsWith('plan.')).map(([k, m]) => [k.slice(5), m]));
    const others = Object.entries(errors).filter(([k]) => !k.startsWith('plan.') && !k.startsWith('periodic_plan.'));
    const go = () => {
        start.transform((d) => ({ rows: activation.row_ids, plan: d.record_plan && payable > 0 ? d.payment.plan : null, option: d.record_plan && payable > 0 ? d.payment.option : null, periodic_plan: d.record_plan && ortho ? d.periodic_plan : null, request_key: d.request_key, zero_price_ok: payable === 0 && !ortho?.patient }));
        start.post(route('plans.start', planId), { preserveScroll: true, preserveState: 'errors', onSuccess: onClose });
    };
    return (
        <Modal open onClose={onClose} title="شروع درمان‌ها" wide>
            <div className="grid gap-4">
                <ul className="grid gap-1 text-[13px]">
                    {rows.map((r) => <li key={r.id} className="flex justify-between gap-3"><span>{r.service}{r.teeth.length > 0 && ` · ${teethText(r.teeth)}`}</span><span>{money(r.patient_share)}</span></li>)}
                    {activation.discount > 0 && <li className="flex justify-between gap-3 text-muted"><span>تخفیف پرونده</span><span>{money(activation.discount)}</span></li>}
                    <li className="flex justify-between gap-3 font-semibold"><span>قابل پرداخت</span><span>{money(payable)}</span></li>
                    {ortho && <li className="text-muted">{periodicText({ service: ortho.service, patient: ortho.patient, installments: start.data.periodic_plan.count, down_percent: start.data.periodic_plan.down_percent })}</li>}
                </ul>
                <p className="text-[12px] text-muted">ردیف‌های دیگر پرونده همان‌طور که هستند می‌مانند؛ یک قرارداد و یک برنامهٔ اقساط برای همین درمان‌ها.</p>
                {(payable > 0 || (ortho?.patient ?? 0) > 0) && (
                    <>
                        <ChoiceCards size="sm" columns={2} value={start.data.record_plan ? 1 : 0} onChange={(v) => start.setData('record_plan', v === 1)}
                            options={[{ value: 1, label: 'ثبت اقساط با شروع' }, { value: 0, label: 'بعداً در «مالی»' }]} />
                        {start.data.record_plan && payable > 0 && <PaymentChoice payable={payable} options={options} rule={rule} value={start.data.payment} onChange={(v) => start.setData('payment', v)} errors={planErrors} />}
                        {start.data.record_plan && ortho && ortho.patient > 0 && (
                            <section className="grid gap-3 rounded-xl border border-line p-3" aria-label={`اقساط ${ortho.service}`}>
                                <p className="text-[13px] font-medium">{ortho.service}: اقساط و قرارداد جدا</p>
                                <PlanTerms total={ortho.patient} value={start.data.periodic_plan} onChange={(v) => start.setData('periodic_plan', v)} errors={periodicErrors} />
                            </section>
                        )}
                    </>
                )}
                {others.map(([k, m]) => <p key={k} className="text-[13px] text-bad" role="alert">{m}</p>)}
                <div className="flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={onClose}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={start.processing} onClick={go}><Play size={16} />شروع</button>
                </div>
            </div>
        </Modal>
    );
}

/** The file's instalment plans and its contract, issued once for the rows activated together from the first row's treatment. */
function MoneyCard({ plans, contracts, leadTreatment }: { plans: Props['payment_plans']; contracts: Props['contracts']; leadTreatment: number | null }) {
    if (!leadTreatment) return null;
    return (
        <Card title="قرارداد و اقساط">
            <div className="grid gap-3 text-[13px]">
                {plans.map((p) => <p key={p.id}>{p.title}: {money(p.total)}{p.installments > 0 && ` در ${faNum(p.installments)} قسط`}{p.status === 'awaiting_contract' && <span className="text-warn"> · منتظر قرارداد</span>}</p>)}
                {contracts.map((c) => <p key={c.id} className="flex items-center gap-1"><FileText size={14} />{c.title}{c.taken_on && ` · ${faDate(c.taken_on)}`}</p>)}
                {contracts.length === 0 && <p className="text-muted">قرارداد هنوز صادر نشده است؛ از دکمهٔ پایین صفحه.</p>}
            </div>
        </Card>
    );
}
