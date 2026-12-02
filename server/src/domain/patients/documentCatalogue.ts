/**
 * The base catalogue of patient document kinds, their groups and treatment phases (phase 3.1,
 * decisions/0064). Pure data and rules, no database: the process language (bpms/graph.ts) names
 * these kinds, and documentKinds.ts adds each clinic's own on top.
 *
 * Rules: the codes of the first seven kinds (opg, ceph, photos, scan, consent, contract, other) and
 * payment_receipt never change, since treatment prerequisites, process steps and the patient app hold
 * them. The groups follow the owner's needs analysis (2026-10-27), the phases Dolphin's timepoints.
 * Never: rename or remove a base code.
 */

/** The phases of a treatment a document can belong to, in treatment order. */
export const PHASES = { initial: 'پیش از درمان', progress: 'حین درمان', final: 'پایان درمان', retention: 'نگهداری' } as const;
export type Phase = keyof typeof PHASES;

/** The groups, each with the phases its documents can belong to (an empty list: no phase at all). */
export const GROUPS = {
    radiograph: { label: 'رادیوگرافی', phases: ['initial', 'progress', 'final', 'retention'] },
    photo: { label: 'عکس و اسکن', phases: ['initial', 'progress', 'final', 'retention'] },
    diagnosis: { label: 'تشخیص و طرح درمان', phases: ['initial', 'progress'] },
    referral: { label: 'ارجاع و مکاتبه', phases: ['initial', 'progress', 'final', 'retention'] },
    legal: { label: 'رضایت و قانونی', phases: [] },
    finance: { label: 'مالی و بیمه', phases: [] },
    closing: { label: 'پایان و نگهداری', phases: ['final', 'retention'] },
    other: { label: 'سایر', phases: ['initial', 'progress', 'final', 'retention'] },
} as const satisfies Record<string, { label: string; phases: readonly Phase[] }>;
export type Group = keyof typeof GROUPS;

/** The base kinds every clinic starts with, in the order they are offered. */
export const BASE: Array<{ code: string; group: Group; label: string }> = [
    { code: 'opg', group: 'radiograph', label: 'OPG' },
    { code: 'ceph', group: 'radiograph', label: 'سفالومتری لترال' },
    { code: 'ceph_pa', group: 'radiograph', label: 'سفالومتری PA' },
    { code: 'cbct', group: 'radiograph', label: 'CBCT' },
    { code: 'periapical', group: 'radiograph', label: 'پری‌اپیکال یا بایت‌وینگ' },
    { code: 'hand_wrist', group: 'radiograph', label: 'رادیوگرافی مچ دست' },
    { code: 'photos', group: 'photo', label: 'عکس‌های داخل و خارج دهانی' },
    { code: 'photo_intraoral', group: 'photo', label: 'عکس داخل دهانی' },
    { code: 'photo_extraoral', group: 'photo', label: 'عکس خارج دهانی' },
    { code: 'scan', group: 'photo', label: 'اسکن یا قالب' },
    { code: 'consult_form', group: 'diagnosis', label: 'فرم مشاوره' },
    { code: 'diagnosis', group: 'diagnosis', label: 'تشخیص' },
    { code: 'treatment_plan', group: 'diagnosis', label: 'طرح درمان' },
    { code: 'lab_setup', group: 'diagnosis', label: 'ست‌آپ لابراتوار' },
    { code: 'progress_report', group: 'diagnosis', label: 'گزارش پیشرفت' },
    // Written with a pen or a finger on the clinic's tablet (decisions/0333): a note, a sketch, a chart of the teeth.
    { code: 'handwritten_note', group: 'diagnosis', label: 'یادداشت دست‌نویس' },
    // Issued from «نسخهٔ تازه» on the clinic's letterhead (decisions/0334); the patient sees it.
    { code: 'prescription', group: 'diagnosis', label: 'نسخهٔ دارو' },
    { code: 'referral_in', group: 'referral', label: 'نامهٔ ارجاع وارده' },
    { code: 'referral_out', group: 'referral', label: 'ارجاع به بیرون' },
    { code: 'referral_internal', group: 'referral', label: 'ارجاع داخلی' },
    { code: 'specialist_reply', group: 'referral', label: 'پاسخ متخصص' },
    // The doctor's signed lab order, fixed as sent (decisions/0291).
    { code: 'lab_order', group: 'referral', label: 'دستور لابراتوار' },
    { code: 'consent', group: 'legal', label: 'رضایت‌نامه' },
    { code: 'guardian_consent', group: 'legal', label: 'رضایت ولی (زیر ۱۸ سال)' },
    { code: 'contract', group: 'legal', label: 'قرارداد امضاشده' },
    { code: 'medical_history', group: 'legal', label: 'سابقهٔ پزشکی امضاشده' },
    { code: 'id_card', group: 'legal', label: 'کپی کارت ملی' },
    { code: 'invoice', group: 'finance', label: 'صورت‌حساب' },
    { code: 'insurance_invoice', group: 'finance', label: 'صورت‌حساب بیمه' },
    // The insurer's approval of a treatment, which a treatment's condition may ask for (decisions/0297).
    { code: 'insurance_approval', group: 'finance', label: 'تأییدیهٔ بیمه' },
    { code: 'payment_receipt', group: 'finance', label: 'رسید پرداخت' },
    { code: 'final_report', group: 'closing', label: 'گزارش پایان درمان' },
    { code: 'retainer_instructions', group: 'closing', label: 'دستور نگهدارنده' },
    { code: 'retainer_order', group: 'closing', label: 'سفارش نگهدارنده' },
    { code: 'certificate', group: 'closing', label: 'گواهی پایان درمان' },
    { code: 'other', group: 'other', label: 'سایر' },
];

/**
 * How long a document serves a new treatment (decisions/0197): `always`, `treatment` (each treatment
 * needs its own, like a contract) or a number of months before the treatment starts.
 */
export type Validity = 'always' | 'treatment' | number;

/**
 * The catalogue's validity per base kind; every other kind is `always`. The OPG's six months are the
 * owner's rule (2026-11-01); the rest were decided by the development team under the owner's go
 * 2026-11-01 (to review), and each clinic can change them on «انواع مدرک».
 */
export const DEFAULT_VALIDITY: Record<string, Validity> = {
    opg: 6,
    ceph: 6,
    ceph_pa: 6,
    hand_wrist: 6,
    periapical: 6,
    cbct: 12,
    photos: 3,
    photo_intraoral: 3,
    photo_extraoral: 3,
    scan: 3,
    consent: 'treatment',
    guardian_consent: 'treatment',
    insurance_approval: 'treatment',
    contract: 'treatment',
    treatment_plan: 'treatment',
};

/** The kind every picture of the standard series is filed under. */
export const SERIES_KIND = 'photos';

/**
 * The standard orthodontic photo series: three of the face, three intraoral, two occlusal (the
 * American Board of Orthodontics' set; the sheet's layout is the client's). A series photo is filed
 * under `photos`, the kind treatment prerequisites name, and its view says which picture it is
 * (decisions/0066).
 */
export const PHOTO_VIEWS = {
    extra_front: 'صورت روبه‌رو',
    extra_smile: 'لبخند',
    extra_profile: 'نیم‌رخ',
    intra_right: 'داخل دهان، راست',
    intra_front: 'داخل دهان، روبه‌رو',
    intra_left: 'داخل دهان، چپ',
    occlusal_upper: 'اکلوزال بالا',
    occlusal_lower: 'اکلوزال پایین',
} as const;
export type PhotoView = keyof typeof PHOTO_VIEWS;

/** Every base kind's label by code: what prerequisites and process steps may name. */
export const BASE_KIND_LABELS: Record<string, string> = Object.fromEntries(BASE.map((k) => [k.code, k.label]));
export const BASE_GROUP: Record<string, Group> = Object.fromEntries(BASE.map((k) => [k.code, k.group]));

/** The fields of a kind the rules below need. */
export interface KindRef {
    code: string;
    group: Group;
}

/** The group of a kind; an unknown code (a kind removed from the code) counts as «سایر». */
export function groupOf(kinds: KindRef[], code: string): Group {
    return kinds.find((k) => k.code === code)?.group ?? 'other';
}

/**
 * The phase a document of this group most likely belongs to: before its treatment started is
 * initial, after it ended is final, in between is progress. Null for a group without phases or a
 * document without a treatment. Inputs are YYYY-MM-DD days.
 */
export function guessPhase(group: Group, day: string, treatment: { started: string | null; ended: string | null } | null): Phase | null {
    const phases: readonly Phase[] = GROUPS[group].phases;
    if (!phases.length || !treatment) return null;
    const pick = (p: Phase) => (phases.includes(p) ? p : phases[0]);
    if (!treatment.started || day <= treatment.started) return pick('initial');
    if (treatment.ended && day >= treatment.ended) return pick('final');
    return pick('progress');
}

