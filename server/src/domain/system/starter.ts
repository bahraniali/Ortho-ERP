import { READY_TEMPLATES } from '../services/readyTemplates.js';
import { rootCategoryFor } from '../services/categories.js';
import { assignTypeOwners } from '../scheduling/typeOwners.js';
import { linkFormsToVisits } from '../services/visitForms.js';
import { giveTreatmentsTheirPaths } from '../services/ownPath.js';
import { giveTreatmentsTheirActions } from '../services/ownActions.js';
import { giveTreatmentsTheirSessions } from '../services/treatmentSessions.js';
import { type Tx } from '../../db/index.js';
import { toJson } from '../../db/json.js';
import { checkGraph, graphSchema, type Graph } from '../bpms/graph.js';
import { seedMedicalItems } from '../medical/medical.js';
import { definitionSchema, type Definition } from '../services/definition.js';
import type { Branch } from '../services/branches.js';
import { CONSULTATION_SERVICE } from '../patients/status.js';

/**
 * What a new clinic starts with: the default appointment types and quotas, and the consultation,
 * fixed and aligner processes and services. Everything here is an ordinary editable record; the
 * clinician changes durations, quotas, intervals and prices from the settings pages.
 *
 * Orthodontics only with its branch (decisions/0280, owner 2026-11-08): a clinic that does not list `ortho`
 * starts with the general visit types and a short consultation; `seedOrtho` adds the orthodontic part later, when the branch is switched on.
 * Never: overwrite or republish what a clinic already has; everything is added by code, once.
 */

export const DEFAULT_TYPES = [
    { code: 'consult', name: 'مشاوره', duration_min: 30, is_heavy: 0, self_bookable: 0, color: '#6366f1' },
    { code: 'records', name: 'رکوردگیری', duration_min: 30, is_heavy: 0, self_bookable: 0, color: '#0ea5e9' },
    { code: 'bonding', name: 'نصب براکت', duration_min: 75, is_heavy: 1, self_bookable: 0, color: '#ef4444' },
    { code: 'aligner_delivery', name: 'تحویل الاینر', duration_min: 30, is_heavy: 0, self_bookable: 0, color: '#14b8a6', needs_lab: 1 },
    { code: 'adjustment', name: 'ویزیت ماهانه', duration_min: 20, is_heavy: 0, self_bookable: 1, color: '#22c55e' },
    { code: 'aligner_checkup', name: 'کنترل الاینر', duration_min: 20, is_heavy: 0, self_bookable: 1, color: '#10b981' },
    { code: 'emergency', name: 'اورژانس', duration_min: 20, is_heavy: 0, self_bookable: 0, color: '#f97316' },
    { code: 'debond', name: 'برداشتن براکت', duration_min: 60, is_heavy: 1, self_bookable: 0, color: '#a855f7' },
    { code: 'retainer', name: 'تحویل نگهدارنده', duration_min: 30, is_heavy: 0, self_bookable: 0, color: '#8b5cf6' },
    { code: 'retention_check', name: 'کنترل نگهدارنده', duration_min: 15, is_heavy: 0, self_bookable: 1, color: '#64748b' },
] as const;

/** The visit types above that only orthodontics books; `consult` and `emergency` serve every branch. */
export const ORTHO_TYPE_CODES: ReadonlySet<string> = new Set(DEFAULT_TYPES.map((t) => t.code).filter((c) => c !== 'consult' && c !== 'emergency'));

/** Quotas: bonding at most 3 a day and 2 a session, debond 2 a day, at most 2 heavy visits back to back. */
const DEFAULT_RULES: Array<{ kind: string; type: string | null; max: number }> = [
    { kind: 'max_per_day', type: 'bonding', max: 3 },
    { kind: 'max_per_session', type: 'bonding', max: 2 },
    { kind: 'max_per_day', type: 'debond', max: 2 },
    { kind: 'max_consecutive_heavy', type: null, max: 2 },
];

export type StageIn = Partial<Graph['stages'][number]> & Pick<Graph['stages'][number], 'key' | 'label' | 'kind' | 'outcomes'>;
/** Before active treatment the clinician must have reviewed the medical history in the last year. */
export const reviewedHistory = { label: 'سابقه پزشکی بررسی‌شده توسط پزشک', when: { fact: 'medical:reviewed_days', op: 'lte' as const, value: 365 }, mode: 'block' as const, override: 'clinical' as const };

/**
 * Bonding waits for good enough hygiene and for every prerequisite referral to come back; both are
 * the doctor's to pass with a reason (owner's flowchart 2026-11-01, decisions/0174).
 */
const readyForBonding = [
    // Only a recorded «ضعیف» stops: a patient never examined is not held back for a missing note.
    { label: 'بهداشت دهان در آخرین معاینه ضعیف نبوده', when: { fact: 'clinical:hygiene', op: 'neq' as const, value: 'poor' }, mode: 'block' as const, override: 'clinical' as const },
    { label: 'درمان‌های پیش‌نیاز ارجاع‌شده انجام شده', when: { fact: 'referral:open', op: 'lte' as const, value: 0 }, mode: 'block' as const, override: 'clinical' as const },
];

/**
 * The treatment plan is signed first, then the contract (owner's flowchart 2026-11-01, decisions/0173
 * and 0175). Who signs for a patient under 18 is the `signature.minor_signer` policy, not the process.
 */
const signedPlanAndContract = [
    { label: 'طرح درمان امضاشده در پرونده', when: { fact: 'document:treatment_plan', op: 'exists' as const }, mode: 'block' as const, override: 'document' as const },
    { label: 'قرارداد امضاشده در پرونده', when: { fact: 'document:contract', op: 'exists' as const }, mode: 'block' as const, override: 'document' as const },
    // The clinic's default guardian consent (decisions/0297), in this hand-made path's words: met for an adult, or
    // once the guardian signed the plan or the contract (under 18 the code goes to the guardian).
    { label: 'رضایت ولی (بیمار زیر ۱۸ سال)', when: { fact: 'consent:guardian', op: 'exists' as const }, mode: 'block' as const, override: 'document' as const },
];

const done = (next: string | null, label = 'انجام شد') => ({ key: 'done', label, next, actions: [] });

export const contractStage = (next: string): StageIn => ({
    key: 'contract',
    label: 'امضای طرح درمان و قرارداد',
    kind: 'task',
    role: 'reception',
    description: 'اول طرح درمان، بعد قرارداد امضا شود؛ برای بیمار زیر ۱۸ سال ولی امضا می‌کند.',
    checklist: ['امضای طرح درمان (زیر ۱۸ سال: ولی)', 'امضای قرارداد'],
    prerequisites: signedPlanAndContract,
    outcomes: [done(next)],
});

const retentionStages = (): StageIn[] => [
    {
        key: 'retainer',
        label: 'تحویل نگهدارنده',
        patient_text: 'نگهدارنده را همان‌طور که پزشک گفته بپوشید و هنگام غذا خوردن در جعبه‌اش بگذارید.',
        kind: 'appointment',
        role: 'clinician',
        appointment_type: 'retainer',
        interval: { min_days: 0, max_days: 14 },
        outcomes: [done('retention_check')],
    },
    {
        key: 'retention_check',
        label: 'کنترل نگهدارنده',
        kind: 'appointment',
        role: 'clinician',
        appointment_type: 'retention_check',
        interval: { min_days: 80, max_days: 100 },
        outcomes: [
            { key: 'again', label: 'کنترل بعدی', next: 'retention_check', actions: [] },
            { key: 'finish', label: 'پایان دوره نگهداری', next: null, actions: [{ type: 'set_recall', title: 'فراخوان سالانه کنترل نگهدارنده', days: 365, role: 'reception' }] },
        ],
    },
];

export const STARTER_PROCESSES: Array<{ code: string; name: string; summary: string; stages: StageIn[]; start: string }> = [
    {
        code: 'consultation',
        name: 'مشاوره و تشکیل پرونده',
        summary: 'از مشاوره اول تا مدارک تشخیصی، درمان‌های پیش‌نیاز و نوبت باند (فلوچارت مطب).',
        start: 'consult_visit',
        stages: [
            {
                key: 'consult_visit',
                label: 'ویزیت مشاوره',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'consult',
                description: 'یک روز قبل از نوبت با بیمار تماس بگیرید و بپرسید OPG تهیه کرده یا نه؛ بدون OPG نوبت تازه بدهید.',
                checklist: ['تماس یک روز قبل و پرسیدن OPG', 'معاینه بالینی', 'بررسی OPG', 'توضیح گزینه‌های درمان'],
                prerequisites: [
                    // OPG is the one document a first visit cannot do without (owner 2026-11-01:
                    // «هنوز برای ویزیت نیاز به OPG هست»); passing without it needs a reason.
                    { label: 'OPG بیمار', when: { fact: 'document:opg', op: 'exists' }, mode: 'block', override: 'document' },
                    { label: 'سابقه پزشکی تکمیل‌شده', when: { fact: 'medical:complete', op: 'exists' }, mode: 'warn', override: 'clinical' },
                ],
                outcomes: [
                    { key: 'records', label: 'نیاز به درمان دارد', next: 'file_and_advance', actions: [] },
                    { key: 'not_yet', label: 'درمان در آینده', next: null, actions: [{ type: 'set_recall', title: 'تماس ۶ماهه برای مشاورهٔ دوباره', days: 180, role: 'reception' }] },
                    { key: 'declined', label: 'بیمار فعلاً تصمیم نگرفت', next: null, actions: [{ type: 'create_lead', note: 'بعد از مشاوره تصمیم نگرفت.' }] },
                    { key: 'no_need', label: 'نیاز به درمان ندارد', next: null, actions: [] },
                ],
            },
            {
                key: 'file_and_advance',
                label: 'تشکیل پرونده و پیش‌دریافت',
                kind: 'task',
                role: 'reception',
                sla_hours: 24,
                description: 'پیش‌دریافت را از حساب بیمار با «پیش‌دریافت درمان» بگیرید؛ هنگام شروع درمان از قسط اول کم می‌شود.',
                checklist: ['ثبت «پیش‌دریافت درمان» برای خدمت انتخاب‌شده', 'دادن رسید به بیمار', 'نوبت قالب‌گیری'],
                outcomes: [done('records_visit', 'دریافت شد')],
            },
            {
                key: 'records_visit',
                label: 'قالب‌گیری و آموزش بهداشت',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'records',
                interval: { min_days: 0, max_days: 21 },
                on_enter: [{ type: 'request_document', kind: 'ceph', role: 'reception' }],
                checklist: ['قالب یا اسکن', 'آموزش بهداشت توسط دستیار', 'ارجاع برای تهیهٔ مدارک تشخیصی (سفالومتری، عکس‌ها)'],
                outcomes: [done('records_wait')],
            },
            {
                key: 'records_wait',
                label: 'صبر ۷ روزه برای مدارک',
                kind: 'wait',
                wait_days: 7,
                outcomes: [{ key: 'done', label: 'گذشت', next: 'records_check', actions: [] }],
            },
            {
                key: 'records_check',
                label: 'مدارک تشخیصی رسید؟',
                kind: 'auto',
                outcomes: [
                    { key: 'arrived', label: 'رسید', next: 'treatment_plan', when: { fact: 'document:ceph', op: 'exists' }, actions: [] },
                    { key: 'call', label: 'هنوز نرسیده', next: 'records_call', when: { fact: 'stage:records_call:count', op: 'lte', value: 0 }, actions: [] },
                    { key: 'late', label: '۳ هفته گذشت', next: 'records_decide', actions: [] },
                ],
            },
            {
                key: 'records_call',
                label: 'تماس پیگیری مدارک',
                kind: 'task',
                role: 'reception',
                sla_hours: 24,
                outcomes: [done('records_wait_more', 'تماس گرفته شد')],
            },
            {
                key: 'records_wait_more',
                label: 'صبر تا ۳ هفته',
                // 7 + 14 = three weeks from the referral, the owner's second deadline.
                kind: 'wait',
                wait_days: 14,
                outcomes: [{ key: 'done', label: 'گذشت', next: 'records_check', actions: [] }],
            },
            {
                key: 'records_decide',
                label: 'تعیین وضعیت: مدارک نیامد',
                kind: 'decision',
                role: 'reception',
                description: 'دوباره تماس بگیرید و بپرسید هنوز درمان را می‌خواهد یا نه.',
                checklist: ['تماس مجدد با بیمار'],
                outcomes: [
                    { key: 'arrived', label: 'مدارک رسید', next: 'treatment_plan', actions: [] },
                    { key: 'again', label: 'پیگیری دوباره', next: 'records_wait_more', actions: [] },
                    { key: 'close', label: 'اتمام پیگیری', next: null, actions: [{ type: 'create_lead', note: 'مدارک تشخیصی را نیاورد.' }] },
                ],
            },
            {
                key: 'treatment_plan',
                label: 'طرح درمان',
                kind: 'decision',
                role: 'clinician',
                sla_hours: 168,
                checklist: ['تحلیل رکوردها', 'انتخاب نوع درمان', 'تخمین مدت و هزینه'],
                outcomes: [
                    { key: 'prerequisites', label: 'نیاز به درمان پیش‌نیاز', next: 'prereq_refer', actions: [] },
                    { key: 'accepted', label: 'آمادهٔ شروع درمان', next: 'bond_booking', actions: [] },
                    { key: 'declined', label: 'بیمار نپذیرفت', next: null, actions: [{ type: 'create_lead', note: 'طرح درمان را نپذیرفت.' }] },
                ],
            },
            {
                key: 'prereq_refer',
                label: 'ارجاع برای درمان‌های پیش‌نیاز',
                kind: 'task',
                role: 'clinician',
                description: 'نامهٔ ارجاع را از «نامه‌ها» بفرستید؛ تا پاسخ ثبت نشود ارجاع باز می‌ماند و نصب براکت منتظر آن است.',
                outcomes: [done('prereq_wait', 'ارجاع داده شد')],
            },
            {
                key: 'prereq_wait',
                label: 'صبر یک‌ماهه برای پیش‌نیاز',
                kind: 'wait',
                wait_days: 30,
                outcomes: [{ key: 'done', label: 'گذشت', next: 'prereq_check', actions: [] }],
            },
            {
                key: 'prereq_check',
                label: 'پیش‌نیازها انجام شد؟',
                kind: 'auto',
                outcomes: [
                    { key: 'done', label: 'همه انجام شد', next: 'bond_booking', when: { fact: 'referral:open', op: 'lte', value: 0 }, actions: [] },
                    { key: 'open', label: 'هنوز باز است', next: 'prereq_call', actions: [] },
                ],
            },
            {
                key: 'prereq_call',
                label: 'تماس پیگیری درمان پیش‌نیاز',
                kind: 'task',
                role: 'reception',
                sla_hours: 48,
                description: 'اگر بیمار برای گرفتن نوبت درمان پیش‌نیاز کمک می‌خواهد، نوبتش را هماهنگ کنید.',
                outcomes: [
                    { key: 'helped', label: 'نوبت پیش‌نیاز هماهنگ شد', next: 'prereq_wait', actions: [] },
                    { key: 'later', label: 'پیگیری ماه بعد', next: 'prereq_wait', actions: [] },
                    { key: 'done', label: 'بیمار گفت انجام شده', next: 'bond_booking', actions: [] },
                ],
            },
            {
                key: 'bond_booking',
                label: 'شروع درمان و نوبت باند',
                kind: 'task',
                role: 'reception',
                sla_hours: 48,
                description: 'درمان ارتودنسی را از «شروع درمان» بسازید؛ بیمار (زیر ۱۸ سال: ولی) طرح درمان و بعد قرارداد را امضا می‌کند و نوبت نصب براکت گرفته می‌شود.',
                outcomes: [done(null)],
            },
        ],
    },
    {
        code: 'ortho_fixed',
        name: 'ارتودنسی ثابت',
        summary: 'امضای طرح درمان و قرارداد، نصب براکت، ویزیت‌های ماهانه، برداشتن براکت و نگهداری.',
        // Signing comes before the bonding is booked: booking checks the stage's prerequisites, and
        // the contract is what makes the installments owed (decisions/0171, 0175).
        start: 'contract',
        stages: [
            contractStage('bonding'),
            {
                key: 'bonding',
                label: 'نصب براکت',
                description: 'یک روز قبل بهداشت و درمان‌های پیش‌نیاز را بررسی کنید؛ اگر آماده نیست نوبت را جابه‌جا کنید.',
                checklist: ['یک روز قبل: بهداشت و درمان‌های پیش‌نیاز', 'نصب براکت'],
                patient_text: 'تا چند روز دندان‌ها کمی حساس‌اند؛ غذای نرم بخورید. از خوراکی سفت و چسبناک دوری کنید و بعد از هر وعده مسواک بزنید.',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'bonding',
                prerequisites: [{ label: 'OPG بیمار', when: { fact: 'document:opg', op: 'exists' }, mode: 'block', override: 'clinical' }, reviewedHistory, ...readyForBonding],
                outcomes: [done('adjustment')],
            },
            {
                key: 'adjustment',
                label: 'ویزیت ماهانه',
                patient_text: 'هر ماه سیم و کش‌ها تنظیم می‌شوند. اگر براکتی جدا شد یا سیم آزارتان داد، پیش از نوبت با مطب تماس بگیرید.',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'adjustment',
                interval: { min_days: 28, max_days: 42 },
                outcomes: [
                    { key: 'continue', label: 'ادامه درمان', next: 'adjustment', actions: [] },
                    { key: 'ready', label: 'آماده برداشتن براکت', next: 'debond', actions: [] },
                ],
            },
            {
                key: 'debond',
                label: 'برداشتن براکت',
                patient_text: 'پس از برداشتن براکت، نگهدارنده تحویل می‌گیرید. پوشیدن منظم آن نتیجهٔ درمان را نگه می‌دارد.',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'debond',
                interval: { min_days: 14, max_days: 42 },
                outcomes: [done('retainer')],
            },
            ...retentionStages(),
        ],
    },
    {
        code: 'ortho_aligner',
        name: 'الاینر',
        summary: 'قرارداد، اسکن، سفارش لابراتوار، تحویل و کنترل‌های دوره‌ای.',
        start: 'contract',
        stages: [
            contractStage('scan'),
            {
                key: 'scan',
                label: 'اسکن و رکوردگیری',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'records',
                interval: { min_days: 0, max_days: 21 },
                prerequisites: [reviewedHistory],
                outcomes: [done('lab_order')],
            },
            {
                key: 'lab_order',
                label: 'سفارش و تأیید طرح الاینر',
                kind: 'approval',
                role: 'clinician',
                sla_hours: 240,
                on_enter: [{ type: 'open_lab_order', note: 'سفارش الاینر' }],
                checklist: ['ارسال سفارش به لابراتوار', 'بررسی و تأیید طرح درمان دیجیتال'],
                outcomes: [{ key: 'approved', label: 'طرح تأیید شد', next: 'production', actions: [] }],
            },
            {
                key: 'production',
                label: 'ساخت الاینرها',
                kind: 'wait',
                wait_days: 21,
                outcomes: [{ key: 'ready', label: 'آماده تحویل', next: 'delivery', actions: [{ type: 'create_task', title: 'هماهنگی نوبت تحویل الاینر', role: 'reception', due_days: 1 }] }],
            },
            {
                key: 'delivery',
                label: 'تحویل الاینر',
                patient_text: 'هر الاینر را روزی ۲۲ ساعت بپوشید و فقط برای غذا و مسواک بردارید.',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'aligner_delivery',
                interval: { min_days: 0, max_days: 14 },
                outcomes: [done('checkup')],
            },
            {
                key: 'checkup',
                label: 'کنترل الاینر',
                kind: 'appointment',
                role: 'clinician',
                appointment_type: 'aligner_checkup',
                interval: { min_days: 42, max_days: 56 },
                outcomes: [
                    { key: 'continue', label: 'ادامه با سری فعلی', next: 'checkup', actions: [] },
                    { key: 'refinement', label: 'نیاز به اصلاح (رفاینمنت)', next: 'lab_order', actions: [] },
                    { key: 'finish', label: 'پایان فاز فعال', next: 'retainer', actions: [] },
                ],
            },
            ...retentionStages(),
        ],
    },
];

// Default values prefill «درمان جدید» (decisions/0226, owner's ask 2026-11-03); the desk changes them per patient.
// Each ready treatment carries its session templates (decisions/0227, readyTemplates.ts).
const jaw = { key: 'jaw', label: 'فک', type: 'jaw', required: true, hint: '', options: [], default: 'both' };

/**
 * The ready orthodontic treatments come connected to the patient app with their type (decisions/0289): the app
 * shows its «درمان» section by it, as it did when the clinic's templates were grouped by type.
 */
const READY_APP_TYPES: Record<string, string> = { ortho_fixed: 'fixed', ortho_aligner: 'aligner' };

export const STARTER_SERVICES: Array<{ code: string; name: string; summary: string; sort: number; definition: unknown }> = [
    {
        code: 'consultation',
        name: 'مشاوره و تشکیل پرونده',
        summary: 'مشاورهٔ اول، رکوردگیری و طرح درمان.',
        sort: 1,
        definition: {
            fields: [
                { key: 'chief_complaint', label: 'شکایت اصلی', type: 'textarea', required: false, hint: '', options: [] },
                { key: 'referral', label: 'نحوه آشنایی', type: 'select', required: false, hint: '', options: [{ value: 'friend', label: 'معرفی دوستان' }, { value: 'dentist', label: 'ارجاع دندانپزشک' }, { value: 'online', label: 'اینترنت' }, { value: 'other', label: 'سایر' }] },
            ],
            documents: [{ kind: 'opg', required: false }],
            pricing: { base: 0 },
            installments: { prepay_percent: 100, count: 0, spacing_days: 30 },
            appointment_types: ['consult', 'records'],
            process: 'consultation',
            session_templates: READY_TEMPLATES.consultation,
        },
    },
    {
        code: 'ortho_fixed',
        name: 'ارتودنسی ثابت',
        summary: 'براکت فلزی یا سرامیکی، با ویزیت‌های ماهانه.',
        sort: 2,
        definition: {
            fields: [
                jaw,
                { key: 'bracket', label: 'نوع براکت', type: 'select', required: true, hint: '', options: [{ value: 'metal', label: 'فلزی' }, { value: 'ceramic', label: 'سرامیکی' }, { value: 'self_ligating', label: 'سلف‌لایگیتینگ' }], default: 'metal' },
                { key: 'extraction', label: 'کشیدن دندان', type: 'yesno', required: false, hint: '', options: [], default: 'no' },
                { key: 'months', label: 'مدت تخمینی (ماه)', type: 'number', required: false, hint: '', options: [], default: 18 },
            ],
            documents: [{ kind: 'opg', required: true }, { kind: 'photos', required: true }, { kind: 'contract', required: true }],
            pricing: { base: 0 },
            installments: { prepay_percent: 30, count: 10, spacing_days: 30 },
            appointment_types: ['bonding', 'adjustment', 'emergency', 'debond', 'retainer', 'retention_check'],
            process: 'ortho_fixed',
            session_templates: READY_TEMPLATES.ortho_fixed,
        },
    },
    {
        code: 'ortho_aligner',
        name: 'الاینر',
        summary: 'درمان با الاینر شفاف، ساخت در لابراتوار.',
        sort: 3,
        definition: {
            fields: [
                jaw,
                { key: 'stages', label: 'تعداد مراحل تخمینی', type: 'number', required: false, hint: '', options: [] },
                { key: 'attachments', label: 'اتچمنت', type: 'yesno', required: false, hint: '', options: [], default: 'yes' },
            ],
            documents: [{ kind: 'opg', required: true }, { kind: 'scan', required: true }, { kind: 'contract', required: true }],
            pricing: { base: 0 },
            installments: { prepay_percent: 40, count: 6, spacing_days: 30 },
            appointment_types: ['records', 'aligner_delivery', 'aligner_checkup', 'emergency', 'retainer', 'retention_check'],
            process: 'ortho_aligner',
            session_templates: READY_TEMPLATES.ortho_aligner,
        },
    },
];

export function starterGraph(p: (typeof STARTER_PROCESSES)[number]): Graph {
    return graphSchema.parse({ start: p.start, stages: p.stages });
}

/**
 * The starter map of a process code, or null when the code is the clinic's own. The process editor
 * offers it to clinics made before the map changed: starter processes are seeded once, so this is
 * how an existing clinic picks up a newer default (decisions/0175). Loading it only fills the
 * editor; nothing is saved until the owner saves or publishes.
 */
export function starterGraphFor(code: string): Graph | null {
    const p = STARTER_PROCESSES.find((x) => x.code === code);
    return p ? starterGraph(p) : null;
}

/** Default week for the first clinician: Saturday to Wednesday, 9–13 and 16–20. */
const DEFAULT_WEEK = [6, 0, 1, 2, 3].flatMap((weekday) => [
    { weekday, start_min: 9 * 60, end_min: 13 * 60 },
    { weekday, start_min: 16 * 60, end_min: 20 * 60 },
]);

/**
 * The consultation of a practice without orthodontics (decisions/0280): one visit and its outcomes. The
 * orthodontic consultation's records, prerequisite referrals and bonding do not apply; the doctor starts the
 * treatment the patient needs from the record.
 */
const GENERAL_CONSULTATION: (typeof STARTER_PROCESSES)[number] = {
    code: 'consultation',
    name: 'مشاوره',
    summary: 'مشاورهٔ اول و تصمیم درباره درمان.',
    start: 'consult_visit',
    stages: [
        {
            key: 'consult_visit',
            label: 'ویزیت مشاوره',
            kind: 'appointment',
            role: 'clinician',
            appointment_type: 'consult',
            checklist: ['معاینه بالینی', 'توضیح گزینه‌های درمان'],
            prerequisites: [{ label: 'سابقه پزشکی تکمیل‌شده', when: { fact: 'medical:complete', op: 'exists' }, mode: 'warn', override: 'clinical' }],
            outcomes: [
                { key: 'treat', label: 'نیاز به درمان دارد', next: null, actions: [] },
                { key: 'not_yet', label: 'درمان در آینده', next: null, actions: [{ type: 'set_recall', title: 'تماس ۶ماهه برای مشاورهٔ دوباره', days: 180, role: 'reception' }] },
                { key: 'declined', label: 'بیمار فعلاً تصمیم نگرفت', next: null, actions: [{ type: 'create_lead', note: 'بعد از مشاوره تصمیم نگرفت.' }] },
                { key: 'no_need', label: 'نیاز به درمان ندارد', next: null, actions: [] },
            ],
        },
    ],
};

/** The consultation service of a practice without orthodontics: no orthodontic records or session template. */
const GENERAL_CONSULTATION_SERVICE: (typeof STARTER_SERVICES)[number] = {
    code: 'consultation',
    name: 'مشاوره',
    summary: 'مشاورهٔ اول و تصمیم درباره درمان.',
    sort: 1,
    definition: {
        fields: [{ key: 'chief_complaint', label: 'شکایت اصلی', type: 'textarea', required: false, hint: '', options: [] }],
        pricing: { base: 0 },
        installments: { prepay_percent: 100, count: 0, spacing_days: 30 },
        appointment_types: ['consult'],
        process: 'consultation',
    },
};

/** What one call adds: visit types, processes and services, each skipped when the clinic has its code. */
interface StarterPart {
    types: ReadonlyArray<(typeof DEFAULT_TYPES)[number]>;
    processes: ReadonlyArray<(typeof STARTER_PROCESSES)[number]>;
    services: ReadonlyArray<(typeof STARTER_SERVICES)[number]>;
    /** The branch whose root category in «درخت درمان» the services open under (decisions/0207). */
    branch: Branch;
}

/** Add the part's records the clinic lacks, by code; the quotas of the visit types it adds. The consultation is published at once, paid treatments wait as drafts (decisions/0301). */
async function addStarterPart(tx: Tx, clinicId: number, userId: number | null, part: StarterPart): Promise<void> {
    const types = new Map((await tx.selectFrom('appointment_types').select(['id', 'code']).where('clinic_id', '=', clinicId).execute()).map((t) => [t.code, t.id]));
    let sort = Number((await tx.selectFrom('appointment_types').select((eb) => eb.fn.max('sort').as('n')).where('clinic_id', '=', clinicId).executeTakeFirst())?.n ?? 0);
    const addedTypes = new Set<string>();
    for (const t of part.types.filter((x) => !types.has(x.code))) {
        const r = await tx.insertInto('appointment_types').values({ clinic_id: clinicId, ...t, buffer_min: 0, needs_clinician: 1, resource_kind: 'chair', sort: ++sort }).executeTakeFirstOrThrow();
        types.set(t.code, Number(r.insertId));
        addedTypes.add(t.code);
    }
    const hasHeavyRule = await tx.selectFrom('capacity_rules').select('id').where('clinic_id', '=', clinicId).where('kind', '=', 'max_consecutive_heavy').executeTakeFirst();
    for (const rule of DEFAULT_RULES) {
        if (rule.type ? !addedTypes.has(rule.type) : hasHeavyRule) continue;
        await tx.insertInto('capacity_rules').values({ clinic_id: clinicId, kind: rule.kind, appointment_type_id: rule.type ? types.get(rule.type)! : null, clinician_id: null, max_count: rule.max }).execute();
    }

    const processes = new Set((await tx.selectFrom('process_definitions').select('code').where('clinic_id', '=', clinicId).execute()).map((p) => p.code));
    const ctx = { appointmentTypes: new Set(types.keys()), processes: new Set([...processes, ...part.processes.map((p) => p.code)]) };
    const now = new Date();
    for (const p of part.processes.filter((x) => !processes.has(x.code))) {
        const g = starterGraph(p);
        const errors = checkGraph(g, ctx);
        if (Object.keys(errors).length) throw new Error(`starter process ${p.code}: ${JSON.stringify(errors)}`);
        const r = await tx.insertInto('process_definitions').values({ clinic_id: clinicId, code: p.code, name: p.name, summary: p.summary }).executeTakeFirstOrThrow();
        const pid = Number(r.insertId);
        const v = await tx.insertInto('process_versions').values({ clinic_id: clinicId, process_id: pid, version_no: 1, status: 'published', graph: toJson(g), created_by: userId, published_by: userId, published_at: now }).executeTakeFirstOrThrow();
        await tx.updateTable('process_definitions').set({ current_version_id: Number(v.insertId) }).where('id', '=', pid).execute();
    }

    const services = new Set((await tx.selectFrom('services').select('code').where('clinic_id', '=', clinicId).execute()).map((x) => x.code));
    const categoryId = await rootCategoryFor(tx, clinicId, part.branch);
    for (const s of part.services.filter((x) => !services.has(x.code))) {
        const d: Definition = definitionSchema.parse(s.definition);
        const r = await tx.insertInto('services').values({ clinic_id: clinicId, code: s.code, name: s.name, category: part.branch, category_id: categoryId, summary: s.summary, sort: s.sort, app_treatment_type: READY_APP_TYPES[s.code] ?? null }).executeTakeFirstOrThrow();
        const sid = Number(r.insertId);
        // A paid treatment starts as a draft until the clinic prices and publishes it, as «درمان‌های آماده» does: a
        // starter published at 0 rials could start a patient at 0 (decisions/0301, after 0295). The consultation is
        // free by nature and is published at once, so a new clinic can book its first patient.
        if (s.code !== CONSULTATION_SERVICE) {
            await tx.insertInto('service_versions').values({ clinic_id: clinicId, service_id: sid, version_no: 1, status: 'draft', definition: toJson(d), created_by: userId }).execute();
            continue;
        }
        const v = await tx.insertInto('service_versions').values({ clinic_id: clinicId, service_id: sid, version_no: 1, status: 'published', definition: toJson(d), created_by: userId, published_by: userId, published_at: now }).executeTakeFirstOrThrow();
        await tx.updateTable('services').set({ current_version_id: Number(v.insertId) }).where('id', '=', sid).execute();
    }
    await assignTypeOwners(tx, clinicId);
    // Each treatment the set added runs a path of its own (decisions/0287).
    await giveTreatmentsTheirPaths(tx, clinicId);
    // Its session forms belong to its visits; a copied or ready form that names another visit loses the link.
    await linkFormsToVisits(tx, clinicId);
    // Each treatment owns its session actions, with the ready visits' open ones (decisions/0288).
    await giveTreatmentsTheirActions(tx, clinicId);
    // …and takes its shape and sessions, its ready forms becoming actions and session defaults (decisions/0296).
    await giveTreatmentsTheirSessions(tx, clinicId);
}

/** The orthodontic starter set: every default visit type, the orthodontic consultation, fixed and aligner. */
const ORTHO_PART: StarterPart = { types: DEFAULT_TYPES, processes: STARTER_PROCESSES, services: STARTER_SERVICES, branch: 'ortho' };

/**
 * Fill a new clinic with the starter set of its branches (decisions/0280). Runs inside the clinic-creating
 * transaction. With orthodontics: as before, every orthodontic visit type, process and service. Without it:
 * the general visit types and a short consultation. The ready treatments of its other branches come from
 * generalSet.ts (install.ts adds them; generalSet imports this module). The clinic's first action catalogue
 * follows its branches on first read (catalogueStore.ts).
 */
export async function seedClinic(tx: Tx, clinicId: number, userId: number | null, clinicianStaffId: number | null, branches: readonly Branch[] = ['general', 'ortho']): Promise<void> {
    await tx.insertInto('resources').values({ clinic_id: clinicId, kind: 'chair', name: 'یونیت ۱' }).execute();
    await seedMedicalItems(tx, clinicId);
    if (clinicianStaffId) await tx.insertInto('working_hours').values(DEFAULT_WEEK.map((w) => ({ clinic_id: clinicId, owner_type: 'staff', owner_id: clinicianStaffId, ...w }))).execute();
    const part: StarterPart = branches.includes('ortho')
        ? ORTHO_PART
        : { types: DEFAULT_TYPES.filter((t) => !ORTHO_TYPE_CODES.has(t.code)), processes: [GENERAL_CONSULTATION], services: [GENERAL_CONSULTATION_SERVICE], branch: 'general' };
    await addStarterPart(tx, clinicId, userId, part);
}

/**
 * Add the orthodontic starter set a clinic lacks, when it switches orthodontics on (decisions/0280): the
 * orthodontic visit types, the fixed and aligner processes and services, published. A clinic that already has
 * a consultation keeps its own. Side effects: none beyond the rows (the caller audits the switch).
 */
export async function seedOrtho(tx: Tx, clinicId: number, userId: number | null): Promise<void> {
    await addStarterPart(tx, clinicId, userId, ORTHO_PART);
}
