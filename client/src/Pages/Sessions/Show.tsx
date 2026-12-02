import { useState } from 'react';
import { Link, router, useForm } from '@inertiajs/react';
import SessionAdvice, { type AdviceToSave, type SessionAdviceData } from '@/Components/advice/SessionAdvice';
import BookingModal, { type BookableStage, type BookingType } from '@/Components/BookingModal';
import ActionFields from '@/Components/clinical/ActionFields';
import ContinueWith, { type ContinueOptions } from '@/Components/clinical/ContinueWith';
import SessionUsage, { type SessionUsageProps } from '@/Components/inventory/SessionUsage';
import MouthPanel, { type Mouth, type WireStep } from '@/Components/clinical/MouthPanel';
import type { ActionDef, DetailValue } from '@/Components/clinical/types';
import { MedicalAlerts } from '@/Components/MedicalHistory';
import { Badge, Card, ChoiceCards, EmptyState, Field, Modal, PageHeader } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ChartPatient } from '@/lib/chartPatient';
import { ask } from '@/lib/confirm';
import { faDateTime, faDay, faNum } from '@/lib/format';
import { CalendarPlus, CheckCircle2, ChevronDown, Copy, ListCheck, Pencil, Plus, Trash2, X } from '@/lib/icons';
import type { MedicalAlert } from '@/types';

/** At a general visit, one source of actions (domain/services/ownActions.ts `ActionGroup`): another treatment, or null for the clinic's. */
interface ActionGroup { treatment_id: number | null; name: string; actions: ActionDef[] }

/** A session as domain/clinical/sessions.ts `sessionView` sends it. */
interface Session {
    id: number;
    status: 'draft' | 'signed' | 'amending';
    status_label: string;
    version: number;
    /** `type`: the visit's appointment type code; its forms come first (decisions/0287). */
    visit: { id: number; status: string; day: string; unit: string | null; type: string | null };
    patient: { id: number; name: string; alerts: MedicalAlert[] };
    treatment: { id: number; service: string } | null;
    stage: { id: number; label: string } | null;
    outcomes: Array<{ key: string; label: string }>;
    /** Picked when the signer picks none: a one-visit treatment's «جلسهٔ دیگر» (decisions/0313). */
    default_outcome: string | null;
    signed: { by: string | null; at: string; outcome: string | null } | null;
    amendments: Array<{ id: number; reason: string; by: string | null; at: string; previous: string[] }>;
    clinician: string | null;
    actions: Array<{ id: number; code: string; label: string; text: string; author: string | null; created_at: string }>;
    late: boolean;
}

/** `from_treatment`: at a general visit, the other treatment (or null: the clinic) the action is taken from. */
interface Staged { code: string; details: Record<string, DetailValue>; from_treatment?: number | null }
/** A form of the treatment; `visit` is the visit it belongs to (decisions/0287), null for any session. */
interface Template { name: string; visit: string | null; actions: Staged[] }

interface Props {
    session: Session;
    /** The actions offered first: the treatment's own that this visit opens (decisions/0288), or every action on offer. */
    actions: ActionDef[];
    /** The treatment's actions this visit keeps closed, under «کارهای دیگر»; still recordable. */
    other_actions: ActionDef[];
    mouth: Mouth;
    previous: { day: string; actions: Staged[] } | null;
    defaults: Record<string, Record<string, DetailValue>>;
    limits: Record<string, Record<string, string[]>>;
    wire_sequence: WireStep[];
    /** The session's treatment templates (decisions/0227): each its own form, as an action, then its catalogue actions. */
    templates: Template[];
    template_actions: ActionDef[];
    jaws: Record<string, string>;
    can_sign: boolean;
    /** What the session takes from stock (decisions/0096); null while the clinic has no items. */
    usage: SessionUsageProps | null;
    /** «توصیه‌های بعد از ویزیت» (decisions/0289); null without a treatment that has advice. */
    advice: SessionAdviceData | null;
    /** At a general visit, the patient's other active treatments' actions and the clinic's general ones (decisions/0296). */
    action_groups: ActionGroup[];
    /** Once signed, the treatment's next visit to book and the visit types (decisions/0299); null when none or no right. */
    next_booking?: { stage: BookableStage; types: BookingType[] } | null;
    /** «ادامه با درمان دیگر» (decisions/0313): for a doctor at a session of a treatment. */
    continue_with?: ContinueOptions | null;
}

/**
 * «جلسهٔ بالینی» (decisions/0057–0060): the patient's name and alerts on top so the wrong patient is
 * never written into; «الان در دهان» so the doctor sees where the treatment stands before anything;
 * the session's actions as sentences; then new actions, picked one by one, from one of the treatment's
 * templates (decisions/0227) or «مثل دفعهٔ قبل», the visit's open actions first and the rest under «کارهای دیگر»
 * (decisions/0288), each started with its four-layer defaults and saved together; then the doctor's signature,
 * which records the stage's outcome, and amendments of a signed session (decisions/0061).
 */
export default function Show({ session, actions, other_actions, mouth, previous, defaults, limits, wire_sequence, templates, template_actions, jaws, can_sign, usage, advice, action_groups = [], next_booking = null, continue_with = null }: Props) {
    const form = useForm<{ actions: Staged[] }>({ actions: [] });
    const staged = form.data.actions;
    // An amendment reopens a signed session for writing, like a draft (decisions/0061).
    const draft = session.status !== 'signed';
    // A template's form is an action of this session too, offered only through its template (decisions/0227).
    const defOf = (code: string, from?: number | null) => (from === undefined ? [...actions, ...other_actions, ...template_actions] : action_groups.find((g) => g.treatment_id === from)?.actions ?? []).find((a) => a.code === code);
    const [othersOpen, setOthersOpen] = useState(false);
    /** Advice edited on the card and not saved yet; the signature carries it (decisions/0295). */
    const [pendingAdvice, setPendingAdvice] = useState<AdviceToSave[] | null>(null);
    const stage =(items: Staged[]) => form.setData('actions', [...staged, ...items.filter((i) => defOf(i.code, i.from_treatment))]);
    const pick = (code: string) => stage([{ code, details: { ...defaults[code] } }]);
    const fromTemplate = (t: Template) => stage(t.actions.map((a) => ({ code: a.code, details: { ...defaults[a.code], ...a.details } })));
    const setDetails = (i: number, key: string, v: DetailValue) => form.setData('actions', staged.map((s, j) => (j === i ? { ...s, details: { ...s.details, [key]: v } } : s)));
    const unstage = (i: number) => form.setData('actions', staged.filter((_, j) => j !== i));
    const errorsOf = (i: number) => Object.fromEntries(Object.entries(form.errors as Record<string, string>).filter(([k]) => k.startsWith(`actions.${i}.`)).map(([k, v]) => [k.slice(`actions.${i}.`.length), v]));

    const save = async () => {
        const jump = staged.find((s) => s.code === 'wire' && skipsAhead(wire_sequence, mouth, s.details));
        if (jump && !(await ask('این سیم بیش از یک قدم از ترتیب سیم‌های پزشک جلوتر است. همین ثبت شود؟', { ok: 'ثبت' }))) return;
        form.post(route('sessions.actions.batch', session.id), { preserveScroll: true, onSuccess: () => form.reset() });
    };

    return (
        <ChartPatient patientId={session.patient.id}>
            <AppLayout title={`جلسهٔ ${session.patient.name}`}>
                <PageHeader
                    title={<Link href={route('patients.show', session.patient.id)} className="hover:text-brand-700">{session.patient.name}</Link>}
                    subtitle={[session.treatment?.service ?? 'بدون درمان', session.stage?.label, session.visit.unit, session.clinician].filter(Boolean).join('، ')}
                    actions={<span className="flex flex-wrap items-center gap-2"><Link href={route('plans.show', session.patient.id)} className="btn-ghost min-h-9 text-[13px]"><ListCheck size={16} />پروندهٔ درمان</Link>{session.late && <Badge tone="gray">ثبت با تأخیر</Badge>}<Badge tone={draft ? 'warn' : 'ok'}>{session.status_label}</Badge></span>}
                />
                {session.patient.alerts.some((a) => a.severity !== 'info') && <div className="mb-4"><MedicalAlerts alerts={session.patient.alerts} /></div>}
                <div className="grid gap-5">
                    {session.signed && <SignedBanner session={session} canAmend={can_sign} />}
                    {session.status === 'signed' && next_booking && <NextBooking patient={session.patient} next={next_booking} />}
                    <MouthPanel mouth={mouth} wire={defOf('wire')} elastic={defOf('elastic')} />
                    <Card title="کارهای درمانی این جلسه" padded={false}>
                        {session.actions.length === 0 ? (
                            <EmptyState title="هنوز کار درمانی‌ای ثبت نشده است." />
                        ) : (
                            <ul className="divide-y divide-line">
                                {session.actions.map((a) => (
                                    <li key={a.id} className="flex items-start gap-3 px-5 py-3">
                                        <div className="min-w-0 flex-1">
                                            <p className="whitespace-pre-line leading-7">{a.text}</p>
                                            <p className="text-[12px] text-muted">{[a.author, faDateTime(a.created_at)].filter(Boolean).join('، ')}</p>
                                        </div>
                                        {draft && (
                                            <button type="button" className="btn-ghost min-h-11 min-w-11 px-2" aria-label="حذف کار درمانی" onClick={() => router.delete(route('sessions.actions.destroy', a.id), { preserveScroll: true })}>
                                                <Trash2 size={16} />
                                            </button>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Card>
                    {draft && (
                        <Card title="کار درمانی تازه">
                            <div className="grid gap-4">
                                {(previous || templates.length > 0) && (
                                    <div className="flex flex-wrap gap-2">
                                        {previous && (
                                            <button type="button" className="btn-secondary min-h-11" onClick={() => stage(previous.actions)}>
                                                <Copy size={16} />مثل دفعهٔ قبل <span className="text-[12px] text-muted">({faDay(previous.day)}، {faNum(previous.actions.length)} کار درمانی)</span>
                                            </button>
                                        )}
                                        {/* This visit's own forms first and marked as such (decisions/0287); the treatment's others after. */}
                                        {[...templates].sort((a, b) => Number(b.visit === session.visit.type) - Number(a.visit === session.visit.type)).map((t, i) => {
                                            const mine = !!session.visit.type && t.visit === session.visit.type;
                                            return <button key={i} type="button" className={`${mine ? 'btn-primary' : 'btn-secondary'} min-h-11`} onClick={() => fromTemplate(t)}>{mine && <span className="text-[12px] opacity-80">فرم این ویزیت:</span>}{t.name}</button>;
                                        })}
                                    </div>
                                )}
                                {other_actions.length > 0 && <p className="text-[13px] font-semibold text-muted">کارهای درمانی این ویزیت</p>}
                                <ChoiceCards columns={4} size="sm" label="کار درمانی تازه" value={null} onChange={pick} options={actions.map((a) => ({ value: a.code, label: a.label }))} />
                                {other_actions.length > 0 && (
                                    <div className="grid gap-2">
                                        <button type="button" className="flex min-h-10 items-center gap-1 text-[13px] font-semibold text-muted" aria-expanded={othersOpen} onClick={() => setOthersOpen(!othersOpen)}>
                                            کارهای دیگر <span className="font-normal">({faNum(other_actions.length)})</span>
                                            <ChevronDown size={16} className={`transition-transform ${othersOpen ? 'rotate-180' : ''}`} />
                                        </button>
                                        {othersOpen && <ChoiceCards columns={4} size="sm" label="کارهای دیگر" value={null} onChange={pick} options={other_actions.map((a) => ({ value: a.code, label: a.label }))} />}
                                    </div>
                                )}
                                {/* A general visit (decisions/0296): the patient's other treatments' actions, each recorded with the treatment it came from. */}
                                {action_groups.map((g) => <ChoiceCards key={g.treatment_id ?? 0} columns={4} size="sm" label={g.name} value={null} onChange={(code: string) => stage([{ code, details: { ...defaults[code] }, from_treatment: g.treatment_id }])} options={g.actions.map((a) => ({ value: a.code, label: a.label }))} />)}
                                {staged.map((s, i) => {
                                    const def = defOf(s.code, s.from_treatment)!;
                                    return (
                                        <section key={i} className="grid gap-3 rounded-xl border border-brand-500/40 bg-canvas p-4" aria-label={def.label}>
                                            <div className="flex items-center justify-between gap-2">
                                                <h3 className="font-semibold">{def.label}</h3>
                                                <button type="button" className="btn-ghost min-h-10 px-2" aria-label={`برداشتن ${def.label}`} onClick={() => unstage(i)}><X size={16} /></button>
                                            </div>
                                            {errorsOf(i).code && <p className="text-[13px] text-bad">{errorsOf(i).code}</p>}
                                            <ActionFields action={def} values={s.details} errors={errorsOf(i)} jaws={jaws} hidden={limits[s.code]} onChange={(k, v) => setDetails(i, k, v)} />
                                        </section>
                                    );
                                })}
                                {staged.length > 0 && (
                                    <div className="flex justify-end gap-2">
                                        <button type="button" className="btn-ghost min-h-11" onClick={() => form.reset()}>انصراف</button>
                                        <button type="button" className="btn-primary min-h-11" disabled={form.processing} onClick={save}>
                                            <Plus size={16} />{staged.length === 1 ? `ثبت ${defOf(staged[0].code, staged[0].from_treatment)?.label}` : `ثبت ${faNum(staged.length)} کار درمانی`}
                                        </button>
                                    </div>
                                )}
                            </div>
                        </Card>
                    )}
                    {usage && <SessionUsage sessionId={session.id} usage={usage} signed={!draft} />}
                    {advice && <SessionAdvice sessionId={session.id} advice={advice} onPending={setPendingAdvice} />}
                    {draft && session.actions.length > 0 && staged.length === 0 && (can_sign ? <SignCard session={session} pendingAdvice={pendingAdvice} /> : <p className="text-[13px] text-muted">پیش‌نویس آماده است؛ پزشک آن را امضا می‌کند.</p>)}
                    {continue_with && <ContinueWith sessionId={session.id} options={continue_with} />}
                    {session.amendments.length > 0 && <Amendments items={session.amendments} />}
                </div>
            </AppLayout>
        </ChartPatient>
    );
}

/**
 * «نوبت بعدی» right after the signature (decisions/0299, review 2026-11-09): the visit the treatment's path opened next
 * («ویزیت ماهانه», the next session of the list), booked here with the same sheet as the record, inside its window.
 */
function NextBooking({ patient, next }: { patient: Session['patient']; next: NonNullable<Props['next_booking']> }) {
    const [open, setOpen] = useState(false);
    return (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-brand-500/40 bg-surface p-4" aria-label="نوبت بعدی">
            <span><span className="block text-[12px] text-muted">قدم بعدی</span><span className="font-semibold">نوبت {next.stage.label}</span></span>
            <button type="button" className="btn-primary min-h-11" onClick={() => setOpen(true)}><CalendarPlus size={16} />نوبت {next.stage.label} بدهید</button>
            {open && <BookingModal open onClose={() => setOpen(false)} types={next.types} patient={{ id: patient.id, name: patient.name, alerts: patient.alerts }} stage={next.stage} />}
        </section>
    );
}

/**
 * The signature (decisions/0061): the stage's outcome when signing records one (picked by itself when
 * the stage has only one), and the session's `version`, so a screen older than someone's last change is
 * refused rather than signed. A prerequisite the stage still misses asks for a reason, as «انجام شد» does.
 * Advice edited and not saved goes with the signature, which saves it before sending (decisions/0295).
 */
function SignCard({ session, pendingAdvice }: { session: Session; pendingAdvice: AdviceToSave[] | null }) {
    const form = useForm({ version: session.version, outcome: session.default_outcome ?? '', reason: '' });
    const errors = form.errors as Record<string, string>;
    const amending = session.status === 'amending';
    const adviceError = errors.advice ?? Object.entries(errors).find(([k]) => k.startsWith('items.'))?.[1];
    const sign = () => {
        // The version on screen now, not when the card first drew: a just-saved action raised it.
        form.transform((d) => ({ ...d, version: session.version, ...(pendingAdvice ? { advice: pendingAdvice } : {}) }));
        form.post(route('sessions.sign', session.id), { preserveScroll: true });
    };
    return (
        <Card title={amending ? 'امضای اصلاحیه' : 'تأیید و بستن جلسه'}>
            <div className="grid gap-4">
                {session.outcomes.length > 1 && (
                    <ChoiceCards columns={2} size="sm" label={`نتیجهٔ ${session.stage?.label ?? 'مرحله'}`} value={form.data.outcome || null} onChange={(v) => form.setData('outcome', v)} options={session.outcomes.map((o) => ({ value: o.key, label: o.label }))} />
                )}
                {session.outcomes.length === 1 && <p className="text-[13px] text-muted">با امضا، {session.stage?.label} با نتیجهٔ «{session.outcomes[0].label}» بسته می‌شود.</p>}
                {amending && <p className="text-[13px] text-muted">مرحلهٔ درمان با امضای اول پیش رفته است؛ امضای اصلاحیه فقط متن جلسه را تأیید می‌کند.</p>}
                {errors.outcome && <p className="text-[13px] text-bad">{errors.outcome}</p>}
                {(errors.reason || form.data.reason) && (
                    <Field label="دلیل شروع بدون انجام شرط" error={errors.reason}>
                        <input className="input" aria-label="دلیل شروع بدون انجام شرط" value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} />
                    </Field>
                )}
                {pendingAdvice && <p className="text-[13px] text-muted">توصیه‌های ویرایش‌شده با امضا ذخیره و همان متن فرستاده می‌شود.</p>}
                {(errors.version || errors.session || adviceError) && <p className="text-[13px] text-bad" role="alert">{errors.version || errors.session || adviceError}</p>}
                <div className="flex justify-end">
                    <button type="button" className="btn-primary min-h-11" disabled={form.processing || (session.outcomes.length > 1 && !form.data.outcome)} onClick={sign}>
                        <CheckCircle2 size={16} />امضا
                    </button>
                </div>
            </div>
        </Card>
    );
}

/** Who signed and when, the outcome recorded, and the doctor's way to amend (with a reason). */
function SignedBanner({ session, canAmend }: { session: Session; canAmend: boolean }) {
    const [open, setOpen] = useState(false);
    const form = useForm({ reason: '' });
    const signed = session.signed!;
    const amend = () => form.post(route('sessions.amend', session.id), { preserveScroll: true, onSuccess: () => { setOpen(false); form.reset(); } });
    return (
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${session.status === 'amending' ? 'border-warn/40 bg-warn/5' : 'border-ok/40 bg-ok/5'}`}>
            <p className="text-[13px] leading-6">
                {session.status === 'amending' ? 'در حال اصلاح؛ امضای قبلی: ' : 'امضا: '}
                {[signed.by, faDateTime(signed.at)].filter(Boolean).join('، ')}
                {signed.outcome && <> — نتیجهٔ مرحله: «{signed.outcome}»</>}
            </p>
            {canAmend && session.status === 'signed' && (
                <button type="button" className="btn-secondary min-h-11" onClick={() => setOpen(true)}><Pencil size={16} />اصلاحیه</button>
            )}
            <Modal open={open} onClose={() => setOpen(false)} title="اصلاح جلسه">
                <div className="grid gap-4">
                    <p className="text-[13px] leading-6 text-muted">متن امضاشده با دلیل اصلاحیه نگه داشته می‌شود و جلسه برای اصلاح باز می‌شود. مرحلهٔ درمان دوباره جابه‌جا نمی‌شود.</p>
                    <Field label="دلیل اصلاحیه" error={form.errors.reason}>
                        <input className="input" aria-label="دلیل اصلاحیه" autoFocus value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} />
                    </Field>
                    <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>انصراف</button>
                        <button type="button" className="btn-primary" disabled={form.processing} onClick={amend}>باز کردن برای اصلاح</button>
                    </div>
                </div>
            </Modal>
        </div>
    );
}

/** Every amendment with its reason and the signed text it replaced, newest first. */
function Amendments({ items }: { items: Session['amendments'] }) {
    return (
        <Card title="اصلاحیه‌ها" padded={false}>
            <ul className="divide-y divide-line">
                {items.map((m) => (
                    <li key={m.id} className="grid gap-1 px-5 py-3">
                        <p className="font-semibold">{m.reason}</p>
                        <p className="text-[12px] text-muted">{[m.by, faDateTime(m.at)].filter(Boolean).join('، ')}</p>
                        <details className="text-[13px]">
                            <summary className="cursor-pointer text-muted">متن امضاشدهٔ پیش از اصلاحیه</summary>
                            <ul className="mt-2 list-disc ps-5 leading-7">{m.previous.map((t, i) => <li key={i}>{t}</li>)}</ul>
                        </details>
                    </li>
                ))}
            </ul>
        </Card>
    );
}

/** A wire more than one step past the jaw's current one in the doctor's sequence; unusual, so confirmed. */
function skipsAhead(sequence: WireStep[], mouth: Mouth, d: Record<string, DetailValue>): boolean {
    const at = (w: WireStep | null) => (w ? sequence.findIndex((s) => s.material === w.material && s.size === w.size) : -1);
    const chosen = at({ material: String(d.material), size: String(d.size) });
    if (chosen < 0) return false;
    const jaws = d.jaw === 'both' ? [mouth.wire.upper, mouth.wire.lower] : [d.jaw === 'lower' ? mouth.wire.lower : mouth.wire.upper];
    return jaws.some((w) => chosen - at(w) > 1);
}
