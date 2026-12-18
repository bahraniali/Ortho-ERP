import CallButton from '@/Components/CallButton';
import PatientInstructions, { type Instruction, type InstructionTemplate } from '@/Components/PatientInstructions';
import { Link, router, useForm, usePage } from '@inertiajs/react';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import AppPatientCard from '@/Components/AppPatientCard';
import MobileChange from '@/Components/patient/MobileChange';
import BookingModal, { type BookingType } from '@/Components/BookingModal';
import LabOrdersCard, { type LabServiceOption } from '@/Components/LabOrders';
import MouthPanel, { type Mouth } from '@/Components/clinical/MouthPanel';
import type { ActionDef } from '@/Components/clinical/types';
import { DocumentSlots, type DocumentSlot } from '@/Components/DocumentUpload';
import PatientDocuments, { type KindGroup } from '@/Components/PatientDocuments';
import PaymentPlans, { type PaymentPlan } from '@/Components/PaymentPlans';
import PatientLedger, { type Ledger } from '@/Components/PatientLedger';
import { MedicalAlerts, MedicalCard, type Medical } from '@/Components/MedicalHistory';
import StageCard, { type OpenStage } from '@/Components/StageCard';
import NextActionLine, { type NextAction } from '@/Components/NextActionLine';
import OpenWorkBar, { type OpenWork } from '@/Components/OpenWorkBar';
import BundleCards, { bundleTitle, type Bundle } from '@/Components/patient/BundleCards';
import CareTeam, { type TeamMember } from '@/Components/patient/CareTeam';
import PathChange from '@/Components/patient/PathChange';
import PatientTags from '@/Components/patient/PatientTags';
// «بیشتر» of the phone's header and «در لابراتوار» (owner 2026-11-15) are in the first-load file (lib/chunks.ts):
// on a cold phone load «بیشتر» was missing until the background file came.
import MoreMenu, { type MenuAction } from '@/Components/rare/MoreMenu';
import LabStepLine from '@/Components/rare/LabStepLine';
import Timeline, { type TimelineEvent } from '@/Components/Timeline';
import type { Intake } from '@/Components/rare/IntakeCard';
import type { PatientFormsProps } from '@/Components/rare/FormsCard';
import type { PatientClubProps } from '@/Components/rare/ClubCard';
import type { Retention } from '@/Components/rare/RetentionCard';
import type { Insurance } from '@/Components/rare/InsuranceCard';
import type { ToothChartData } from '@/Components/rare/ToothChart';
import type { Offer } from '@/Components/rare/OffersCard';
import type { FileGaps, StartableService } from '@/Components/rare/StartTreatment';
import type { LetterWork } from '@/Components/letters/WorkPicker';
import type { LabJob, LabOption } from '@/Components/labwork/types';
import { todayIso } from '@/lib/jalali';
import { Badge, Card, Disclosure, EmptyState, Field, Modal, PageHeader, StatusDot } from '@/Components/ui';
import AppLayout from '@/Layouts/AppLayout';
import { ChartPatient } from '@/lib/chartPatient';
import { STATUS_TONE } from '@/lib/appointments';
import { ask } from '@/lib/confirm';
import { faDate, faDayShort, faNum, faTime, money, toPersianDigits } from '@/lib/format';
import { AlertTriangle, CalendarPlus, ChevronLeft, ChevronRight, FileText, ListCheck, Lock, Message, Pencil, QrCode, Play } from '@/lib/icons';
import { useBranch } from '@/lib/branches';

/** Visit types booked only through «مشاوره» (domain/crm/leads.ts CONSULT_TYPES, decisions/0299). */
const CONSULT_TYPES = ['consult'];
import type { DocumentRow, LabOrderRow, PaymentRow, SharedProps } from '@/types';


/** Opened on few records, so it comes with the background `setup` file (lib/chunks.ts, decisions/0106). */
const IntakeCard = lazy(() => import('@/Components/rare/IntakeCard'));
const FormsCard = lazy(() => import('@/Components/rare/FormsCard'));
const PenNoteCard = lazy(() => import('@/Components/rare/PenNoteCard'));
// «عکس از سنسور» (decisions/0338): the sensor's next images straight into this record.
const SensorCaptureCard = lazy(() => import('@/Components/rare/SensorCapture'));
const PrescriptionCard = lazy(() => import('@/Components/rare/PrescriptionCard'));
const ClubCard = lazy(() => import('@/Components/rare/ClubCard'));
const RetentionCard = lazy(() => import('@/Components/rare/RetentionCard'));
import type { TreatmentOption } from '@/Components/services/treatmentLinks';
const LabJobsCard = lazy(() => import('@/Components/labwork/LabJobsCard'));
const InsuranceCard = lazy(() => import('@/Components/rare/InsuranceCard'));
const ToothChart = lazy(() => import('@/Components/rare/ToothChart'));
const NewLetter = lazy(() => import('@/Components/letters/NewLetter'));
const OffersCard = lazy(() => import('@/Components/rare/OffersCard'));
const NewConsultationModal = lazy(() => import('@/Components/rare/NewConsultationModal'));
// «شروع درمان» and «قدم بعدی» (decisions/0299): opened on few visits, shared with the consultation's page.
const StartTreatment = lazy(() => import('@/Components/rare/StartTreatment'));
const NextStepCard = lazy(() => import('@/Components/rare/NextStepCard'));

interface Patient { id: number; first_name: string; last_name: string; mobile: string | null; national_code: string | null; birth_date: string | null; notes: string | null; app_account_id: number | null; app_link_conflict?: number; app_treatment_type: string | null; app_attached_at: string | null; file_no: number | null }
/** The orthodontic section of a treatment's tab (domain/clinical/chart.ts, decisions/0067). */
interface Chart {
    mouth: Mouth;
    words: { wire?: ActionDef; elastic?: ActionDef };
    sessions: Array<{ id: number; day: string; status: string; status_label: string; signer: string | null; actions: string[] }>;
}
interface Treatment { id: number; status: string; started_at: string; ended_at: string | null; service: string; branch: string; branch_label: string; branch_color: string; version_no: number; app_type: string | null; clinician_id: number | null; clinician: string | null; bundle_id: number | null; teeth: number[]; team: TeamMember[]; document_slots: DocumentSlot[]; chart: Chart | null; form: Array<{ label: string; value: unknown; type: string; options: Array<{ value: string; label: string }> }> }
interface ProcessView {
    id: number;
    treatment_id: number | null;
    open: OpenStage[];
    history: Array<{ id: number; label: string; iteration: number; status: string; outcome: string | null; completed_at: string | null; override_reason: string | null }>;
}
interface Appointment { id: number; day: string; start: string; status: string; status_label: string; type: string; clinician: string | null; stage_instance_id: number | null; override_reason: string | null }

const TREATMENT_STATUS: Record<string, { label: string; tone: 'brand' | 'ok' | 'idle' }> = { active: { label: 'فعال', tone: 'brand' }, completed: { label: 'پایان‌یافته', tone: 'ok' }, stopped: { label: 'متوقف', tone: 'idle' } };

function years(birth: string | null): number | null {
    return birth ? Math.floor((Date.now() - new Date(`${birth}T00:00:00Z`).getTime()) / (365.2425 * 86400_000)) : null;
}

function age(birth: string | null): string | null {
    const y = years(birth);
    return y === null ? null : `${faNum(y)} ساله`;
}

function formValue(f: Treatment['form'][number]): string {
    const label = (v: unknown) => f.options.find((o) => o.value === v)?.label ?? ({ upper: 'فک بالا', lower: 'فک پایین', both: 'هر دو فک', yes: 'بله', no: 'خیر' } as Record<string, string>)[String(v)] ?? String(v);
    return Array.isArray(f.value) ? f.value.map(label).join('، ') : f.type === 'date' ? faDayShort(String(f.value)) : label(f.value);
}

export default function PatientShow({ patient, guardians, documents, treatments, processes, appointments, services, clinicians, document_kinds, types, medical, can_review_medical, payments, plans, ledger, booking_lock, lab, lab_services, instructions, instruction_templates, app_default_type, app_siblings, mobile_change, timeline, letter_templates, treatment_links, letter_work, lab_jobs, dental_labs, patient_tags, intake, forms, club, retention, insurance, tooth_chart, offers, next_action, open_work, bundles, can_reopen_bundles, consultation, suggested_lead, consult_treatments }: {
    patient: Patient;
    guardians: Array<{ id: number; name: string; mobile: string; relation: string | null }>;
    documents: DocumentRow[];
    treatments: Treatment[];
    processes: ProcessView[];
    appointments: Appointment[];
    services: StartableService[];
    /** «پیشنهاد درمان» (decisions/0132); empty without `offers.manage` or `treatments.manage`. */
    offers: Offer[];
    letter_templates: Array<{ code: string; name: string; purpose: string }>;
    /** Each active treatment's letters and lab work, from its own page (decisions/0211). */
    treatment_links: Record<number, Omit<TreatmentOption, 'id' | 'service'>>;
    letter_work: LetterWork | null;
    /** «کار لابراتوار» (decisions/0203): null without `labwork.manage`. */
    lab_jobs: LabJob[] | null;
    patient_tags: { tags: string[]; known: string[] };
    dental_labs: LabOption[];
    clinicians: Array<{ id: number; name: string }>;
    document_kinds: KindGroup[];
    types: Array<BookingType & { code: string }>;
    medical: Medical;
    intake: Intake | null;
    forms: PatientFormsProps | null;
    club: PatientClubProps | null;
    retention: { plan: Retention | null; kinds: Record<string, string>; months: number[] };
    insurance: Insurance;
    /** Left out of partial reloads that do not ask for it (decisions/0118). */
    tooth_chart?: ToothChartData;
    can_review_medical: boolean;
    payments: PaymentRow[] | null;
    /** Null without `payments.record` (decisions/0073). */
    ledger: Ledger | null;
    /** Null without `payments.record` or the full clinic. */
    plans: PaymentPlan[] | null;
    /** An overdue installment: `block` stops new visits, `warn` only warns (decisions/0078). */
    booking_lock: { level: 'warn' | 'block'; message: string } | null;
    /** «دور درمان» (decisions/0199): the file's unit, each holding some of `treatments`. */
    bundles: Bundle[];
    can_reopen_bundles: boolean;
    /** The patient's live consultation on the CRM board, if any (decisions/0234). */
    consultation: { id: number; status: string } | null;
    /** A live lead with this mobile and no record yet, for the desk to link on its page (decisions/0264). */
    suggested_lead: { id: number; name: string } | null;
    /** The treatments a new consultation may be about. */
    consult_treatments: Array<{ id: number; name: string }>;
    /** «کار باز این بیمار» (domain/patients/openWork.ts, decisions/0191). */
    /** domain/patients/nextAction.ts; null without `tasks.view` or nothing to work (decisions/0273). */
    next_action: NextAction | null;
    open_work: OpenWork[];
    /** Null when the clinic has no lab module. */
    lab: { orders: LabOrderRow[]; can_order: boolean } | null;
    lab_services?: LabServiceOption[];
    instructions: Instruction[];
    instruction_templates: InstructionTemplate[];
    /** The app type the patient's treatment is connected to (decisions/0289): the default when joining the app. */
    app_default_type: string | null;
    app_siblings?: string[];
    mobile_change?: { by_code: boolean } | null;
    /** domain/patients/timeline.ts; left out of partial reloads that do not ask for it. */
    timeline?: TimelineEvent[];
}) {
    const { auth, modules } = usePage<SharedProps>().props;
    const [consulting, setConsulting] = useState(false);
    const can = (p: string) => auth!.permissions.includes(p);
    const activeTreatments: TreatmentOption[] = treatments.filter((t) => t.status === 'active').map((t) => ({ id: t.id, service: t.service, letters: treatment_links[t.id]?.letters ?? [], lab: treatment_links[t.id]?.lab ?? { lab_id: null, price_id: null } }));
    const [starting, setStarting] = useState<false | { serviceId: number | null; offerId: number | null }>(false);
    const [writing, setWriting] = useState(false);
    const [booking, setBooking] = useState<{ stage: OpenStage } | 'free' | null>(null);
    const [historyOpen, setHistoryOpen] = useState<Record<number, boolean>>({});
    const name = `${patient.first_name} ${patient.last_name}`;
    const upcoming = appointments.filter((a) => ['held', 'pending_payment', 'confirmed', 'checked_in'].includes(a.status));
    const bookedStages = new Set(upcoming.map((a) => a.stage_instance_id).filter(Boolean));
    const bookable = (s: OpenStage) => ({ id: s.id, label: s.label, type_id: types.find((t) => t.code === s.appointment_type)?.id ?? null, window: s.window });
    // The header «نوبت» offers the stages that wait for a visit, so a monthly visit lands on its stage (decisions/0295).
    const waitingStages = processes.flatMap((p) => p.open).filter((s) => s.kind === 'appointment' && !bookedStages.has(s.id));
    const bookStage = (stageId: number) => {
        const s = waitingStages.find((x) => x.id === stageId);
        if (s) setBooking({ stage: s });
    };
    const treatmentOf = (id: number | null) => treatments.find((t) => t.id === id);
    const light = !patient.file_no;
    // A lab doctor's clinic (lab on, «مطب کامل» off, decisions/0035 and 0380): the record serves lab orders, visits and
    // the app; treatments, plans, letters and consultations are the full clinic's and stay out of sight
    // (owner's launch plan 2026-12-15).
    const labOnly = !modules?.clinic && !!modules?.lab;
    // Retainers follow orthodontics: the card only where the practice works in it (decisions/0280).
    const ortho = useBranch('ortho');
    const fileGaps: FileGaps = { nationalCode: !patient.national_code, medical: !medical.complete, guardian: (years(patient.birth_date) ?? 99) < 18 && guardians.length === 0 };
    // Fixed tabs (decisions/0200): a treatment opens inside «درمان‌ها», not as a tab of its own.
    const tabs: TabDef[] = [
        { key: 'summary', label: 'خلاصه' },
        { key: 'treatments', label: 'درمان‌ها', count: treatments.filter((t) => t.status === 'active').length },
        { key: 'documents', label: 'مدارک', count: documents.length },
        ...(plans || payments || ledger ? [{ key: 'money', label: 'مالی' }] : []),
        // A consultee's light record has no app or instructions yet (decisions/0135).
        // A lab doctor's patient never starts a treatment here, so the app is offered without a file number.
        ...(light && !labOnly ? [] : [{ key: 'app', label: 'اپلیکیشن و دستورها' }]),
    ];
    const [tab, pick] = useTab(tabs, (key) => /^t\d+$/.test(key) && !!treatmentOf(Number(key.slice(1))));
    const current = tab.startsWith('t') ? treatmentOf(Number(tab.slice(1))) : undefined;
    const currentProcess = current && processes.find((p) => p.treatment_id === current.id);

    const bundleItems = treatments.map((t) => ({ id: t.id, service: t.service, status: t.status, clinician: t.team.length ? t.team.filter((m) => m.name).map((m) => `${m.label} ${m.name}`).join('، ') : t.clinician, branch_color: t.branch_color, teeth: t.teeth, open: (processes.find((p) => p.treatment_id === t.id)?.open ?? []).map((x) => x.label) }));
    const bundleCards = (list: Bundle[]) => (
        <BundleCards bundles={list} patientId={patient.id} patientName={name} canManage={can('treatments.manage') || can('patients.manage')} canReopen={can_reopen_bundles} onOpen={(id) => pick(`t${id}`)} items={bundleItems} onBook={can('appointments.manage') ? bookStage : undefined} />
    );
    const openBundles = bundles.filter((b) => b.status === 'open');
    const closedCount = bundles.length - openBundles.length;
    const appointmentList = (rows: Appointment[]) => (
        <ul className="divide-y divide-line">
            {rows.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-[13px]">
                    <span>
                        <Link href={route('calendar', { day: a.day })} className="font-medium hover:text-brand-700">{faDayShort(a.day)} · {faTime(a.start)}</Link>
                        <span className="block text-[12px] text-muted">{a.type}{a.clinician && ` · ${a.clinician}`}{a.override_reason && ' · خارج از قانون'}</span>
                    </span>
                    <StatusDot tone={STATUS_TONE[a.status]}>{a.status_label}</StatusDot>
                </li>
            ))}
        </ul>
    );
    const today = todayIso();
    const nextVisits = appointments.filter((a) => a.day >= today && ['held', 'pending_payment', 'confirmed', 'checked_in'].includes(a.status)).sort((a, b) => (a.day + a.start).localeCompare(b.day + b.start)).slice(0, 2);
    const lastVisits = appointments.filter((a) => a.status === 'completed').slice(0, 3);
    const toothWork = Object.values(tooth_chart?.teeth ?? {}).filter((st) => ['caries', 'fractured', 'to_extract'].includes(st)).length;

    // One way into a consultation (decisions/0299): «مشاوره» opens it on the CRM board, where its visit is booked and
    // its path (OPG, deposit) runs; the live one opens its page. The free «نوبت» no longer books a consultation visit
    // and «شروع درمان» no longer lists the consultation.
    const consultAction: HeaderAction | null = consultation
        ? { key: 'consult', label: 'مشاوره', icon: <Message size={18} />, href: route('leads.show', consultation.id) }
        : suggested_lead
        ? { key: 'consult', label: `متقاضی هم‌شماره: ${suggested_lead.name}`, icon: <Message size={18} />, href: route('leads.show', suggested_lead.id), title: 'متقاضی‌ای با همین موبایل هنوز به پرونده‌ای وصل نیست. اگر همین شخص است، از صفحهٔ متقاضی وصلش کنید.' }
        : can('patients.manage') && !!modules?.clinic ? { key: 'consult', label: 'مشاوره', icon: <Message size={18} />, onClick: () => setConsulting(true) } : null;
    const consultButton = consultAction && <HeaderButton a={consultAction} />;
    // The header's actions in their desktop order; `phoneFirst` names the two a phone keeps beside «بیشتر».
    const headerActions = ([
        can('appointments.manage') && { key: 'book', label: 'نوبت', icon: <CalendarPlus size={18} />, onClick: () => setBooking('free') },
        !labOnly && consultAction,
        !labOnly && (!!letter_templates.length || !!letter_work) && { key: 'letter', label: 'نامه', icon: <FileText size={18} />, onClick: () => setWriting(true) },
        !labOnly && (can('offers.manage') || can('treatments.manage')) && { key: 'plan', label: 'پروندهٔ درمان', icon: <ListCheck size={18} />, href: route('plans.show', patient.id) },
        !labOnly && can('treatments.manage') && { key: 'start', label: 'شروع درمان', icon: <Play size={18} />, onClick: () => setStarting({ serviceId: null, offerId: null }), tone: 'primary' },
        can('patients.manage') && { key: 'edit', label: 'ویرایش پرونده', icon: <Pencil size={18} />, href: route('patients.edit', patient.id), tone: 'icon' },
    ] as Array<HeaderAction | false | null>).filter((a): a is HeaderAction => !!a);
    const onPhone = phoneFirst(headerActions);
    const freeTypes = types.filter((t) => !CONSULT_TYPES.includes(t.code));
    const nextOf = (p: ProcessView) => appointments.filter((a) => a.day >= today && p.open.some((s) => s.id === a.stage_instance_id) && ['held', 'pending_payment', 'confirmed', 'checked_in'].includes(a.status)).sort((a, b) => (a.day + a.start).localeCompare(b.day + b.start))[0] ?? null;

    const processCard = (p: ProcessView, t: Treatment | undefined) => (
        <Card key={p.id} title={<span className="flex items-center gap-2">{t?.service ?? 'مسیر درمان'}{t && <span className="text-[12px] font-normal text-faint">نسخه {faNum(t.version_no)}</span>}</span>}
            actions={t && t.status === 'active' && (
                <span className="flex flex-wrap gap-1">
                    {can('stages.work') && canFinish(p) && <FinishTreatment id={t.id} />}
                    {can('stages.work') && <PathChange treatmentId={t.id} />}
                    {can('treatments.manage') && <StopTreatment id={t.id} />}
                </span>
            )}>
            <div className="grid gap-3">
                {p.open.map((s) => (
                    <StageCard key={s.id} stage={s} booked={bookedStages.has(s.id)} onBook={can('appointments.manage') ? () => setBooking({ stage: s }) : undefined} patientId={patient.id} treatmentId={p.treatment_id} />
                ))}
                {t && <DocumentSlots patientId={patient.id} treatmentId={t.id} slots={t.document_slots} canAdd={can('patients.manage') || can('stages.work')} />}
                {p.history.length > 0 && (
                    <Disclosure title="مراحل انجام‌شده" summary={`${faNum(p.history.length)} مرحله`} open={!!historyOpen[p.id]} onToggle={() => setHistoryOpen({ ...historyOpen, [p.id]: !historyOpen[p.id] })}>
                        <ol className="relative grid gap-3 border-r-2 border-line pr-4">
                            {[...p.history].reverse().map((h) => (
                                <li key={h.id} className="text-[13px]">
                                    <p className="font-medium">{h.label}{h.iteration > 1 && ` (${faNum(h.iteration)})`}</p>
                                    <p className="text-muted">{h.status === 'cancelled' ? 'لغو شد' : h.outcome} · {faDate(h.completed_at)}</p>
                                    {h.override_reason && <p className="text-warn">عبور از قانون: {h.override_reason}</p>}
                                </li>
                            ))}
                        </ol>
                    </Disclosure>
                )}
                {t && <TreatmentForm t={t} />}
            </div>
        </Card>
    );

    return (
        <ChartPatient patientId={patient.id}>
            <AppLayout title={name} wide>
                <PageHeader
                    title={<span className="flex items-center gap-3"><Initials name={name} />{name}</span>}
                    subtitle={
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            {patient.file_no ? <span>پروندهٔ {faNum(patient.file_no)}</span> : <span title="فقط برای مشاوره آمده؛ با شروع اولین درمان شمارهٔ پرونده می‌گیرد."><Badge tone="warn">مراجعه‌کننده</Badge></span>}
                            {patient.mobile && <CallButton number={patient.mobile} patientId={patient.id} />}
                            {patient.mobile && mobile_change && <MobileChange patientId={patient.id} byCode={mobile_change.by_code} />}
                            {age(patient.birth_date) && <span>{age(patient.birth_date)}</span>}
                            {patient.national_code && <span>کد ملی {toPersianDigits(patient.national_code)}</span>}
                            <PatientTags patientId={patient.id} tags={patient_tags.tags} known={patient_tags.known} canEdit={can('patients.manage')} />
                        </span>
                    }
                    actions={
                        <>
                            {/* On a phone the six buttons wrapped onto several lines (owner 2026-11-15): two stay, the rest go in «بیشتر». */}
                            {headerActions.map((a) => <HeaderButton key={a.key} a={a} className={onPhone.has(a.key) ? '' : 'max-sm:hidden'} />)}
                            {headerActions.length > onPhone.size && <MoreMenu className="sm:hidden" items={headerActions.filter((a) => !onPhone.has(a.key))} />}
                        </>
                    }
                />
                {consulting && <Suspense fallback={null}><NewConsultationModal patientId={patient.id} treatments={consult_treatments} onClose={() => setConsulting(false)} /></Suspense>}
                {next_action && <div className="mb-3"><NextActionLine next={next_action} /></div>}
                <div className="mb-3"><OpenWorkBar items={open_work ?? []} /></div>
                {booking_lock && (
                    <div className={`mb-3 flex items-start gap-2 rounded-2xl px-4 py-3 text-[13px] font-medium ${booking_lock.level === 'block' ? 'bg-peach text-peach-ink' : 'bg-sun text-sun-ink'}`} role="note">
                        {booking_lock.level === 'block' ? <Lock size={18} className="mt-0.5 shrink-0" /> : <AlertTriangle size={18} className="mt-0.5 shrink-0" />}
                        <span>{booking_lock.message}{booking_lock.level === 'block' && ' نوبت اورژانس آزاد است؛ نوبت دیگر فقط با ذکر دلیل ثبت می‌شود.'}</span>
                    </div>
                )}
                {/* One alert bar (decisions/0299): the history's alerts, the record's old free text among them as its note. */}
                {medical.alerts.some((a) => a.severity !== 'info') && <div className="mb-3"><MedicalAlerts alerts={medical.alerts} /></div>}
                <PatientTabs tabs={tabs} current={current ? 'treatments' : tab} onChange={pick} />
                {tab === 'summary' && (
                    <div className="grid gap-5 lg:grid-cols-3">
                        <div className="grid content-start gap-5 lg:col-span-2">
                            {labOnly && lab && <LabOrdersCard patientId={patient.id} orders={lab.orders} documents={documents} canOrder={lab.can_order} services={lab_services ?? []} />}
                            {!labOnly && treatments.length === 0 && processes.length === 0 && (
                                <Card>
                                    <EmptyState title="درمان فعالی ندارد." action={<span className="flex flex-wrap justify-center gap-2">{can('treatments.manage') && <button type="button" className="btn-primary" onClick={() => setStarting({ serviceId: null, offerId: null })}><Play size={18} />شروع درمان</button>}{consultButton}</span>}>
                                        با شروع یک خدمت، مراحل آن (قرارداد، ویزیت‌ها، تأییدها) به ترتیب باز می‌شوند.
                                    </EmptyState>
                                </Card>
                            )}
                            {processes.filter((p) => !treatmentOf(p.treatment_id)).map((p) => processCard(p, undefined))}
                            {bundleCards(openBundles)}
                            {closedCount > 0 && (
                                <button type="button" className="btn-ghost justify-start text-[13px]" onClick={() => pick('treatments')}>
                                    {openBundles.length ? '' : 'دورهٔ بازی ندارد · '}{faNum(closedCount)} دورهٔ بسته در «درمان‌ها»<ChevronLeft size={16} />
                                </button>
                            )}
                            {toothWork > 0 && !light && (
                                <button type="button" className="flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-start text-[13px] hover:border-brand-500" onClick={() => pick('treatments')}>
                                    <span className="min-w-0 flex-1">چارت دندان: {faNum(toothWork)} دندان کار باز دارد.</span>
                                    <span className="text-brand-700">دیدن چارت</span><ChevronLeft size={16} className="text-faint" />
                                </button>
                            )}
                            {!labOnly && lab && lab.orders.length > 0 && <LabStepLine orders={lab.orders} onMore={() => pick('documents')} />}
                            {!labOnly && <Suspense fallback={null}><OffersCard patientId={patient.id} offers={offers} canOffer={can('offers.manage') && !!modules?.clinic} canStart={can('treatments.manage')} onStart={(serviceId, offerId) => setStarting({ serviceId, offerId })} /></Suspense>}
                            <MedicalCard patientId={patient.id} medical={medical} canEdit={can('patients.manage')} canReview={can_review_medical} />
                            {light && !labOnly && (
                                <p className="rounded-2xl bg-sky px-4 py-3 text-[13px] text-sky-ink" role="note">
                                    پروندهٔ سبک: این فرد فقط برای مشاوره آمده است. با شروع اولین درمان، شمارهٔ پرونده می‌گیرد و بخش‌های کامل پرونده باز می‌شود.
                                </p>
                            )}
                        </div>
                        <div className="grid content-start gap-5">
                            <Card title="نوبت بعدی" padded={false}>
                                {nextVisits.length ? appointmentList(nextVisits) : <p className="px-5 py-4 text-center text-[13px] text-muted">نوبتی پیش رو نیست.</p>}
                            </Card>
                            {lastVisits.length > 0 && <Card title="آخرین ویزیت‌ها" padded={false}>{appointmentList(lastVisits)}</Card>}
                            <Suspense fallback={null}><IntakeCard patientId={patient.id} intake={intake} canEdit={can('patients.manage')} questionLabels={Object.fromEntries(medical.items.map((i) => [i.code, i.label]))} /></Suspense>
                            {patient.notes && <Card title="یادداشت"><p className="whitespace-pre-line text-[13px]">{patient.notes}</p></Card>}
                        </div>
                    </div>
                )}
                {tab === 'treatments' && (
                    <div className="grid gap-5 lg:grid-cols-3">
                        <div className="grid content-start gap-5 lg:col-span-2">
                            {bundles.length ? bundleCards(bundles) : <Card><EmptyState title="هنوز دورهٔ درمانی ندارد." /></Card>}
                            <Timeline events={timeline ?? []} />
                        </div>
                        <div className="grid content-start gap-5">
                            <Card title="نوبت‌ها" padded={false}>
                                {appointments.length ? appointmentList(appointments.slice(0, 12)) : <p className="px-5 py-6 text-center text-muted">نوبتی ثبت نشده است.</p>}
                            </Card>
                            {lab_jobs && !light && <Suspense fallback={null}><LabJobsCard patientId={patient.id} jobs={lab_jobs} labs={dental_labs} treatments={activeTreatments} /></Suspense>}
                            {!light && ortho && <Suspense fallback={null}><RetentionCard patientId={patient.id} retention={retention.plan} kinds={retention.kinds} defaultMonths={retention.months} canEdit={can('patients.manage')} /></Suspense>}
                        </div>
                        {/* The odontogram takes the page's width (decisions/0322): its teeth and its side panel need it. */}
                        {tooth_chart && !light && <div className="lg:col-span-3"><Suspense fallback={null}><ToothChart patientId={patient.id} chart={tooth_chart} canRecord={can('clinical.draft')} /></Suspense></div>}
                    </div>
                )}
                {current && (
                    <div className="grid gap-5 lg:grid-cols-3">
                        <div className="grid content-start gap-5 lg:col-span-2">
                            <button type="button" className="btn-ghost justify-self-start text-[13px]" onClick={() => pick('treatments')}><ChevronRight size={16} />همهٔ دوره‌ها</button>
                            {current.status === 'active' && currentProcess && (
                                <Suspense fallback={null}>
                                    <NextStepCard patientId={patient.id} treatmentId={current.id} stages={currentProcess.open} booked={[...bookedStages].filter((x): x is number => !!x)} nextVisit={nextOf(currentProcess)}
                                        onBook={can('appointments.manage') ? (s) => setBooking({ stage: s }) : undefined}
                                        appStep={!!modules?.app && !!current.app_type && !patient.app_account_id && can('patients.manage')} onApp={() => pick('app')} />
                                </Suspense>
                            )}
                            {currentProcess ? processCard(currentProcess, current) : <TreatmentSummary t={current} clinicians={clinicians} canEditTeam={can('treatments.manage')} canSeeDoctor={can('appointments.view')} />}
                            {current.chart && <OrthoChart chart={current.chart} canOpen={can('clinical.draft')} />}
                            <Timeline events={timeline ?? []} treatmentId={current.id} />
                        </div>
                        <div className="grid content-start gap-5">
                            {currentProcess && <TreatmentSummary t={current} clinicians={clinicians} canEditTeam={can('treatments.manage')} canSeeDoctor={can('appointments.view')} />}
                            {can('patients.manage') && <CoverSheetButton patientId={patient.id} treatmentId={current.id} />}
                            {/* Documents live in their own tab (owner 2026-11-01); here only how many and a way there. */}
                            <button type="button" className="flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-start text-[13px] hover:border-brand-500" onClick={() => pick('documents')}>
                                <FileText size={18} className="text-faint" />
                                <span className="min-w-0 flex-1">مدارک این درمان: {faNum(documents.filter((d) => d.treatment_id === current.id).length)} فایل</span>
                                <ChevronLeft size={16} className="text-faint" />
                            </button>
                        </div>
                    </div>
                )}
                {tab === 'documents' && (
                    <div className="grid gap-5 lg:grid-cols-3">
                        <div className="grid content-start gap-5 lg:col-span-2">
                            <PatientDocuments patientId={patient.id} documents={documents} groups={document_kinds} treatments={treatments} canAdd={can('patients.manage') || can('stages.work')} />
                        </div>
                        <div className="grid content-start gap-5">
                            {can('patients.manage') && <CoverSheetButton patientId={patient.id} />}
                            {forms && <Suspense fallback={null}><FormsCard patientId={patient.id} forms={forms} /></Suspense>}
                            {(can('patients.manage') || can('stages.work')) && <Suspense fallback={null}><SensorCaptureCard patientId={patient.id} /></Suspense>}
                            {(can('patients.manage') || can('stages.work')) && <Suspense fallback={null}><PenNoteCard patientId={patient.id} /></Suspense>}
                            {can('clinical.draft') && auth?.clinic?.isClinician && <Suspense fallback={null}><PrescriptionCard patientId={patient.id} /></Suspense>}
                            {lab && !labOnly && <LabOrdersCard patientId={patient.id} orders={lab.orders} documents={documents} canOrder={lab.can_order} services={lab_services ?? []} />}
                        </div>
                    </div>
                )}
                {tab === 'money' && (
                    <div className="grid gap-5 lg:grid-cols-2">
                        {ledger && <div className="lg:col-span-2"><PatientLedger patientId={patient.id} ledger={ledger} treatments={treatments} /></div>}
                        {plans && <PaymentPlans patientId={patient.id} plans={plans} treatments={treatments} />}
                        {payments && (payments.length ? <Payments payments={payments} /> : <Card title="پرداخت‌ها"><p className="py-4 text-center text-muted">پرداختی ثبت نشده است.</p></Card>)}
                        {club?.enabled && <Suspense fallback={null}><ClubCard patientId={patient.id} club={club} /></Suspense>}
                        {!light && <Suspense fallback={null}><InsuranceCard patientId={patient.id} insurance={insurance} canEdit={can('patients.manage')} /></Suspense>}
                    </div>
                )}
                {tab === 'app' && (
                    <div className="grid gap-5 lg:grid-cols-2">
                        {modules?.app && <AppPatientCard patient={patient} canManage={can('patients.manage')} defaultType={app_default_type} siblings={app_siblings ?? []} />}
                        <PatientInstructions patientId={patient.id} instructions={instructions} templates={instruction_templates ?? []} inApp={!!patient.app_account_id} canEdit={can('patients.manage') || can('stages.work')} />
                    </div>
                )}
                {writing && (
                    <Suspense fallback={null}>
                        <NewLetter onClose={() => setWriting(false)} patientId={patient.id} templates={letter_templates} work={letter_work} chartTeeth={tooth_chart?.teeth ?? {}} treatments={activeTreatments} />
                    </Suspense>
                )}
                {starting !== false && (
                    <Suspense fallback={null}>
                        <StartTreatment preset={starting} onClose={() => setStarting(false)} patientId={patient.id} services={services} offers={offers} clinicians={clinicians} fileGaps={light ? fileGaps : null} documents={documents} kinds={document_kinds}
                            openBundle={(() => { const b = bundles.find((x) => x.kind === 'general' && x.status === 'open'); return b ? bundleTitle(b, name) : null; })()} appOffer={!!modules?.app && !patient.app_account_id && !!patient.mobile} />
                    </Suspense>
                )}
                {booking && (
                    <BookingModal open onClose={() => setBooking(null)} types={booking === 'free' ? freeTypes : types} patient={{ id: patient.id, name, alerts: medical.alerts }}
                        stage={booking === 'free' ? null : bookable(booking.stage)} waiting={booking === 'free' ? waitingStages.map(bookable) : []} />
                )}
            </AppLayout>
        </ChartPatient>
    );
}

interface TabDef { key: string; label: string; color?: string; faint?: boolean; count?: number }

/** One of the header's actions: a «بیشتر» entry on a phone, a button on a computer. */
interface HeaderAction extends MenuAction { tone?: 'primary' | 'icon' }

/** The actions a phone keeps beside «بیشتر», most used first: a visit, then a new treatment (decided by the development team under the owner's go 2026-11-15; to review). */
const PHONE_FIRST = ['book', 'start', 'consult', 'plan', 'letter', 'edit'];
function phoneFirst(actions: HeaderAction[]): Set<string> {
    const keys = new Set(actions.map((a) => a.key));
    return new Set(PHONE_FIRST.filter((k) => keys.has(k)).slice(0, 2));
}

/** A header action as a button or a link, drawn as it always was on a computer (the edit pencil without words). */
function HeaderButton({ a, className = '' }: { a: HeaderAction; className?: string }) {
    const look = `${a.tone === 'primary' ? 'btn-primary' : a.tone === 'icon' ? 'btn-ghost' : 'btn-secondary'} ${className}`;
    const body = a.tone === 'icon' ? a.icon : <>{a.icon}{a.label}</>;
    const label = a.tone === 'icon' ? a.label : undefined;
    return a.href
        ? <Link href={a.href} className={look} title={a.title} aria-label={label}>{body}</Link>
        : <button type="button" className={look} title={a.title} aria-label={label} onClick={a.onClick}>{body}</button>;
}

/**
 * The open tab, kept in the address (`?tab=`) so a reload or a shared link opens the same tab. The
 * address is replaced, not pushed: tabs are views of one page, not pages of their own.
 */
function useTab(tabs: TabDef[], also: (key: string) => boolean = () => false): [string, (key: string) => void] {
    const wanted = () => new URLSearchParams(window.location.search).get('tab') ?? 'summary';
    const [tab, setTab] = useState(wanted);
    // A visit that lands here with its own tab (the new treatment after «شروع درمان», decisions/0299) keeps the page
    // mounted, so the tab follows the address Inertia arrived at.
    const { url: pageUrl } = usePage();
    useEffect(() => setTab(wanted()), [pageUrl]);
    const pick = (key: string) => {
        setTab(key);
        const url = new URL(window.location.href);
        if (key === 'summary') url.searchParams.delete('tab');
        else url.searchParams.set('tab', key);
        window.history.replaceState(window.history.state, '', url);
    };
    // A tab that is gone (a link to another patient's treatment, or a hidden money tab) falls back to the summary.
    return [tabs.some((t) => t.key === tab) || also(tab) ? tab : 'summary', pick];
}

/**
 * The patient page's tab row; it scrolls sideways on a phone, its edges fading so the cut-off tabs show there is
 * more. Each treatment's tab wears its branch's colour.
 */
function PatientTabs({ tabs, current, onChange }: { tabs: TabDef[]; current: string; onChange: (key: string) => void }) {
    const rail = useRef<HTMLDivElement>(null);
    useChipSlide(rail, current);
    return (
        // Tabs as pills on one rail (decisions/0347): the open one a raised chip; a treatment's tab keeps its branch dot.
        // The fade covers only the rail's side padding at either end, so a tab is never dimmed once scrolled into view.
        <div className="-mx-4 mb-5 overflow-x-auto px-4 sm:mx-0 sm:px-0 max-sm:[mask-image:linear-gradient(to_left,transparent,#000_1.25rem,#000_calc(100%-1.25rem),transparent)]">
        <div ref={rail} className="flex w-max gap-1 rounded-2xl bg-subtle p-1" role="tablist" aria-label="بخش‌های پرونده">
            {tabs.map((t) => (
                <button key={t.key} type="button" role="tab" aria-selected={t.key === current} onClick={() => onChange(t.key)}
                    className={`press relative isolate flex min-h-10 shrink-0 items-center gap-2 rounded-xl px-3.5 text-[14px] ${t.key === current ? 'font-semibold text-ink' : `hover:text-ink ${t.faint ? 'text-faint' : 'text-muted'}`}`}>
                    {t.key === current && <span data-chip aria-hidden className="absolute inset-0 -z-10 rounded-xl bg-surface shadow-card" />}
                    {t.color && <BranchDot color={t.color} />}
                    {t.label}
                    {!!t.count && <span className="rounded-full bg-line px-1.5 text-[12px] tabular-nums text-muted">{faNum(t.count)}</span>}
                </button>
            ))}
        </div>
        </div>
    );
}

/**
 * The open tab's chip slides from the tab before (owner 2026-11-15): 180 ms, transform only, so the tab's content
 * shows at once and only the chip moves. Measured before paint (FLIP): the chip starts over the old tab and settles
 * on the new one. Nothing moves for a device set to reduce motion (the CSS rule does not reach the Web Animations API).
 */
function useChipSlide(rail: RefObject<HTMLDivElement | null>, current: string) {
    // Kept against the rail, not the window, so a page or rail scrolled between two clicks does not throw the chip.
    const last = useRef<{ left: number; width: number } | null>(null);
    useLayoutEffect(() => {
        const chip = rail.current?.querySelector<HTMLElement>('[data-chip]');
        if (!chip || !rail.current) return;
        const box = chip.getBoundingClientRect();
        const to = { left: box.left - rail.current.getBoundingClientRect().left, width: box.width };
        const from = last.current;
        last.current = to;
        if (!from || from.width === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        chip.style.transformOrigin = 'left';
        chip.animate([{ transform: `translateX(${from.left - to.left}px) scaleX(${from.width / to.width})` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    }, [current]);
}

/** The patient's initials on a pastel tile, the family picked from the name so a person keeps the same colour. */
const INITIAL_TONES = ['bg-lav text-lav-ink', 'bg-mint text-mint-ink', 'bg-peach text-peach-ink', 'bg-sun text-sun-ink', 'bg-sky text-sky-ink'];
function Initials({ name }: { name: string }) {
    const parts = name.trim().split(/\s+/);
    const letters = [parts[0]?.[0], parts.length > 1 ? parts[parts.length - 1][0] : undefined].filter(Boolean).join('\u200c');
    const tone = INITIAL_TONES[[...name].reduce((h, ch) => h + ch.charCodeAt(0), 0) % INITIAL_TONES.length];
    return <span className={`flex size-12 shrink-0 items-center justify-center rounded-2xl text-[18px] ${tone}`} aria-hidden>{letters}</span>;
}

function BranchDot({ color }: { color: string }) {
    return <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />;
}

/** A treatment's facts: branch, status, dates, doctor, and the service form filled at its start. */
function TreatmentSummary({ t, clinicians, canEditTeam, canSeeDoctor }: { t: Treatment; clinicians: Array<{ id: number; name: string }>; canEditTeam: boolean; canSeeDoctor: boolean }) {
    return (
        <Card title={<span className="flex items-center gap-2"><BranchDot color={t.branch_color} />{t.branch_label}</span>} actions={<StatusDot tone={TREATMENT_STATUS[t.status]?.tone ?? 'idle'}>{TREATMENT_STATUS[t.status]?.label ?? t.status}</StatusDot>}>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                <div><dt className="text-faint">خدمت</dt><dd className="font-medium">{t.service} <span className="font-normal text-faint">نسخه {faNum(t.version_no)}</span></dd></div>
                {!t.team.length && <div><dt className="text-faint">پزشک</dt><dd className="font-medium">{t.clinician && t.clinician_id && canSeeDoctor ? <Link href={route('doctors.show', t.clinician_id)} className="hover:text-brand-700">{t.clinician}</Link> : t.clinician ?? '—'}</dd></div>}
                <div><dt className="text-faint">شروع</dt><dd className="font-medium">{faDate(t.started_at)}</dd></div>
                <div><dt className="text-faint">پایان</dt><dd className="font-medium">{t.ended_at ? faDate(t.ended_at) : '—'}</dd></div>
                {t.team.length > 0 && <CareTeam treatmentId={t.id} team={t.team} clinicians={clinicians} canEdit={canEditTeam && t.status === 'active'} />}
            </dl>
            {!t.chart && t.status !== 'active' && <div className="mt-3"><TreatmentForm t={t} /></div>}
        </Card>
    );
}

function TreatmentForm({ t }: { t: Treatment }) {
    if (!t.form.length) return null;
    return (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-canvas p-3 text-[13px] sm:grid-cols-3">
            {t.form.map((f) => <div key={f.label}><dt className="text-faint">{f.label}</dt><dd className="font-medium">{formValue(f)}</dd></div>)}
        </dl>
    );
}

/**
 * The orthodontic section (owner's decision 2026-10-27: only orthodontics has one in alpha): what is in
 * the mouth now and every session with its actions, newest first. Read only; a session opens on its own
 * page for those who may write sessions.
 */
function OrthoChart({ chart, canOpen }: { chart: Chart; canOpen: boolean }) {
    return (
        <>
            <MouthPanel mouth={chart.mouth} wire={chart.words.wire} elastic={chart.words.elastic} />
            <Card title="جلسه‌های درمان" padded={false}>
                {chart.sessions.length ? (
                    <ol className="divide-y divide-line">
                        {chart.sessions.map((s) => (
                            <li key={s.id} className="grid gap-1 px-5 py-3 text-[13px]">
                                <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    {canOpen ? <Link href={route('sessions.show', s.id)} className="font-semibold hover:text-brand-700">{faDayShort(s.day)}</Link> : <span className="font-semibold">{faDayShort(s.day)}</span>}
                                    <StatusDot tone={s.status === 'draft' ? 'warn' : 'ok'}>{s.status_label}</StatusDot>
                                    {s.signer && <span className="text-faint">امضا: {s.signer}</span>}
                                </p>
                                {s.actions.length ? <ul className="list-disc ps-5 leading-7 text-muted">{s.actions.map((a, i) => <li key={i}>{a}</li>)}</ul> : <p className="text-faint">کار درمانی‌ای ثبت نشده است.</p>}
                            </li>
                        ))}
                    </ol>
                ) : (
                    <p className="px-5 py-6 text-center text-muted">هنوز جلسه‌ای ثبت نشده است.</p>
                )}
            </Card>
        </>
    );
}

/**
 * «برگهٔ اول مدارک بیمار» (decisions/0069): a printed QR page to put in front of this patient's papers in the
 * scanner; «مدارک بی‌پرونده» then suggests this patient (and treatment) for the pages after it.
 */
function CoverSheetButton({ patientId, treatmentId }: { patientId: number; treatmentId?: number }) {
    return (
        <Card title="اسکن مدارک کاغذی">
            <p className="mb-3 text-[13px] text-muted">برگهٔ اول مدارک بیمار را چاپ کنید و پیش از کاغذها در اسکنر بگذارید؛ در «مدارک بی‌پرونده» همین بیمار{treatmentId ? ' و همین درمان' : ''} پیشنهاد می‌شود.</p>
            <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary" onClick={() => router.post(route('cover_sheets.store', patientId), treatmentId ? { treatment_id: treatmentId } : {})}><QrCode size={16} />برگهٔ اول مدارک بیمار</button>
                <Link href={route('documents.inbox')} className="btn-ghost">مدارک بی‌پرونده</Link>
            </div>
        </Card>
    );
}

/**
 * A one-visit treatment the doctor sent round again (decisions/0313) may be ended by the desk: its one open visit can
 * both repeat and end the path. Pure.
 */
const canFinish = (p: ProcessView) => p.open.length === 1 && p.open[0].kind === 'appointment' && p.open[0].outcomes.some((o) => o.next === null) && p.open[0].outcomes.some((o) => o.next === p.open[0].key);

/** «درمان تمام شد»: the desk ends a one-visit treatment the patient needs nothing more of (treatments.finish). */
function FinishTreatment({ id }: { id: number }) {
    const [open, setOpen] = useState(false);
    const form = useForm({ note: '' });
    const e = form.errors as Record<string, string | undefined>;
    return (
        <>
            <button type="button" className="btn-ghost text-[13px]" onClick={() => setOpen(true)}>درمان تمام شد</button>
            <Modal open={open} onClose={() => setOpen(false)} title="درمان تمام شد">
                <p className="mb-3 text-[13px] text-muted">پزشک جلسهٔ دیگری لازم دانسته بود. اگر بیمار کار دیگری از این درمان ندارد، درمان بسته می‌شود.</p>
                <Field label="توضیح (اختیاری)" error={e.note ?? e.stage}><input className="input" value={form.data.note} onChange={(ev) => form.setData('note', ev.target.value)} /></Field>
                <div className="mt-4 flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>انصراف</button>
                    <button type="button" className="btn-primary" disabled={form.processing} onClick={() => form.post(route('treatments.finish', id), { preserveScroll: true, onSuccess: () => setOpen(false) })}>درمان تمام شد</button>
                </div>
            </Modal>
        </>
    );
}

function StopTreatment({ id }: { id: number }) {
    const [open, setOpen] = useState(false);
    const form = useForm({ reason: '' });
    return (
        <>
            <button type="button" className="btn-ghost text-[13px]" onClick={() => setOpen(true)}>توقف درمان</button>
            <Modal open={open} onClose={() => setOpen(false)} title="توقف درمان">
                <p className="mb-3 text-[13px] text-muted">مراحل باز بسته و نوبت‌های آینده این درمان لغو می‌شوند. سابقه می‌ماند.</p>
                <Field label="دلیل" error={form.errors.reason}><input className="input" autoFocus value={form.data.reason} onChange={(e) => form.setData('reason', e.target.value)} /></Field>
                <div className="mt-4 flex justify-end gap-2">
                    <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>انصراف</button>
                    <button type="button" className="btn-danger" disabled={form.processing || !form.data.reason.trim()} onClick={() => form.post(route('treatments.stop', id), { preserveScroll: true, onSuccess: () => setOpen(false) })}>توقف درمان</button>
                </div>
            </Modal>
        </>
    );
}

function Payments({ payments }: { payments: PaymentRow[] }) {
    if (!payments.length) return null;
    return (
        <Card title="پرداخت‌ها" padded={false}>
            <ul className="divide-y divide-line">
                {payments.slice(0, 10).map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-[13px]">
                        <span>
                            <span className="font-medium">{money(p.amount)}</span>
                            <span className="block text-[12px] text-muted">{p.method_label}{p.ref_id ? ` · ${p.ref_id}` : p.tracking_code ? ` · ${p.tracking_code}` : ''}</span>
                        </span>
                        <span className="text-left text-[12px]">
                            <StatusDot tone={p.status === 'paid' ? 'ok' : p.status === 'submitted' ? 'warn' : 'idle'}>{p.status_label}</StatusDot>
                            <span className="block text-faint">{faDate(p.paid_at ?? p.created_at)}</span>
                        </span>
                    </li>
                ))}
            </ul>
        </Card>
    );
}

