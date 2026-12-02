/**
 * «تکمیل پرونده», the record completion engine (phase 5.1, decisions/0082): what is missing from the
 * clinic's records, found by rules, each gap given to whoever can fill it.
 *
 * Rules (owner's design 2026-10-27, see docs/decisions/0082):
 * - a gap is never stored: each rule reads the records, so filling the gap anywhere (the patient
 *   page, the wizard, the app) makes it go away by itself;
 * - each rule has an owner: clinical gaps go to the visit's doctor (an unrecorded visit also to whoever
 *   may draft for the doctors), the others to whoever holds the rule's permission;
 * - a gap that should not be filled is answered «مورد ندارد» (with a reason, hidden for good) or
 *   «بعداً» (hidden until a day); the clinic chooses which rules run (policy `completion.gaps`);
 * - clinical gaps look back VISIT_WINDOW_DAYS; older visits are history, not work.
 * Never: change a record (reading only, apart from the answers), or show a person a gap of another
 * clinic or one they cannot act on.
 */
import { db, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, isIsoDate, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { LATE_WINDOW_DAYS } from '../clinical/sessions.js';
import type { AuthUser } from '../identity/users.js';
import type { Permission } from '../identity/roles.js';
import { documentSlotsFor } from '../patients/documentSlots.js';
import { policy } from '../policies/policies.js';
import { COVERING_STATUSES } from '../payments/plans.js';

/** The rules, in the order the page shows them, with who may act on each. */
export const GAP_TYPES = {
    visit_unrecorded: { label: 'ویزیت بدون کار درمانی', action: 'ثبت کارهای درمانی', permission: 'clinical.draft' },
    session_unsigned: { label: 'جلسهٔ امضانشده', action: 'تأیید و بستن جلسه', permission: 'clinical.sign' },
    document_missing: { label: 'مدرک نیامده', action: 'تکمیل مدارک', permission: 'patients.manage' },
    contract_unsigned: { label: 'قرارداد امضانشده', action: 'امضای قرارداد', permission: 'patients.manage' },
    installment_overdue: { label: 'قسط معوق', action: 'پیگیری پرداخت', permission: 'payments.record' },
    patient_details: { label: 'مشخصات ناقص', action: 'تکمیل مشخصات', permission: 'patients.manage' },
    letter_unanswered: { label: 'نامهٔ بی‌پاسخ', action: 'پیگیری نامه', permission: 'clinical.draft' },
} as const satisfies Record<string, { label: string; action: string; permission: Permission }>;
export type GapType = keyof typeof GAP_TYPES;
const TYPES = Object.keys(GAP_TYPES) as GapType[];

/**
 * How far back an unrecorded visit or an unsigned session is still work: as long as a visit may still
 * be written late (decided by the development team under the owner's go 2026-10-31; to review).
 */
export const VISIT_WINDOW_DAYS = LATE_WINDOW_DAYS;

/**
 * How long a sent letter may wait for its reply before it is a gap (decisions/0090; decided by the
 * development team under the owner's go 2026-10-31; to review).
 */
export const LETTER_WAIT_DAYS = 14;

/** One gap. `key` names it for an answer; `staff_id` is the doctor it belongs to, for clinical gaps. */
export interface Gap {
    key: string;
    type: GapType;
    patient: { id: number; name: string };
    /** The day it is about (the visit, the due date), or null. */
    day: IsoDate | null;
    detail: string;
    staff_id: number | null;
    /** The record the gap is on, for the page's link: a visit, a session, a treatment or the patient. */
    ref: { visit_id?: number; session_id?: number; treatment_id?: number; letter_id?: number };
}

const nameOf = (r: { first_name: string; last_name: string }) => `${r.first_name} ${r.last_name}`.trim();

/** Done visits with a doctor and no action written in any of their sessions. */
async function unrecordedVisits(conn: Conn, clinicId: number, since: IsoDate): Promise<Gap[]> {
    const rows = await conn
        .selectFrom('visits as v')
        .innerJoin('patients as p', 'p.id', 'v.patient_id')
        .leftJoin('appointments as a', 'a.id', 'v.appointment_id')
        .leftJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .select((eb) => ['v.id', 'v.day', 'v.kind', 'p.id as patient_id', 'p.first_name', 'p.last_name', 't.name as type', eb.fn.coalesce('v.clinician_id', 'a.clinician_id').as('staff_id')])
        .where('v.clinic_id', '=', clinicId)
        .where('v.status', '=', 'done')
        .where('v.day', '>=', since)
        .where((eb) => eb.or([eb('v.clinician_id', 'is not', null), eb('a.clinician_id', 'is not', null)]))
        .where(({ not, exists, selectFrom }) =>
            not(exists(selectFrom('clinical_sessions as s').innerJoin('clinical_actions as ca', 'ca.session_id', 's.id').select('ca.id').whereRef('s.visit_id', '=', 'v.id').where('ca.removed_at', 'is', null))),
        )
        .orderBy('v.day', 'desc')
        .execute();
    return rows.map((r) => ({ key: `visit_unrecorded:visit:${r.id}`, type: 'visit_unrecorded', patient: { id: r.patient_id, name: nameOf(r) }, day: r.day, detail: r.type ?? (r.kind === 'emergency' ? 'اورژانس' : 'بدون نوبت'), staff_id: r.staff_id == null ? null : Number(r.staff_id), ref: { visit_id: r.id } }));
}

/** Sessions with actions still waiting for the signature after their visit's day. */
async function unsignedSessions(conn: Conn, clinicId: number, since: IsoDate, today: IsoDate): Promise<Gap[]> {
    const rows = await conn
        .selectFrom('clinical_sessions as s')
        .innerJoin('visits as v', 'v.id', 's.visit_id')
        .innerJoin('patients as p', 'p.id', 's.patient_id')
        .select((eb) => ['s.id', 's.status', 's.clinician_id', 'v.day', 'p.id as patient_id', 'p.first_name', 'p.last_name', eb.selectFrom('clinical_actions as ca').select((e) => e.fn.countAll<number>().as('n')).whereRef('ca.session_id', '=', 's.id').where('ca.removed_at', 'is', null).as('actions')])
        .where('s.clinic_id', '=', clinicId)
        .where('s.status', 'in', ['draft', 'amending'])
        .where('v.day', '>=', since)
        .where('v.day', '<', today)
        .orderBy('v.day', 'desc')
        .execute();
    return rows
        .filter((r) => Number(r.actions) > 0)
        .map((r) => ({ key: `session_unsigned:session:${r.id}`, type: 'session_unsigned', patient: { id: r.patient_id, name: nameOf(r) }, day: r.day, detail: r.status === 'amending' ? 'اصلاحیهٔ امضانشده' : `${Number(r.actions).toLocaleString('fa-IR')} کار درمانی`, staff_id: r.clinician_id, ref: { session_id: r.id } }));
}

/** Patients of active treatments, by id, for the treatment-based rules. */
async function activeTreatmentRows(conn: Conn, clinicId: number) {
    return conn
        .selectFrom('patient_treatments as t')
        .innerJoin('patients as p', 'p.id', 't.patient_id')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['t.id', 't.clinician_id', 't.started_at', 's.name as service', 'p.id as patient_id', 'p.first_name', 'p.last_name', 'p.national_code', 'p.mobile', 'p.file_no'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.status', '=', 'active')
        .orderBy('t.started_at', 'desc')
        .execute();
}
type TreatmentRow = Awaited<ReturnType<typeof activeTreatmentRows>>[number];

/** A required document kind an active treatment has none of, one gap per kind. */
async function missingDocuments(clinicId: number, treatments: TreatmentRow[]): Promise<Gap[]> {
    const slots = await documentSlotsFor(clinicId);
    return treatments.flatMap((t) =>
        (slots.get(t.patient_id)?.[t.id] ?? [])
            .filter((s) => s.required && !s.have)
            .map((s): Gap => ({ key: `document_missing:treatment:${t.id}:${s.kind}`, type: 'document_missing', patient: { id: t.patient_id, name: nameOf(t) }, day: null, detail: `${s.label}${s.stale ? ' (نسخهٔ موجود قدیمی است)' : ''} · ${t.service}`, staff_id: t.clinician_id, ref: { treatment_id: t.id } })),
    );
}

/** Active treatments with no signed treatment contract (a contract is issued only by its signature, decisions/0076). */
async function unsignedContracts(conn: Conn, clinicId: number, treatments: TreatmentRow[]): Promise<Gap[]> {
    if (!treatments.length) return [];
    const signed = new Set(
        (await conn.selectFrom('documents').select('treatment_id').where('clinic_id', '=', clinicId).where('template', 'like', 'treatment_contract@%').where('treatment_id', 'in', treatments.map((t) => t.id)).execute()).map((d) => d.treatment_id),
    );
    return treatments.filter((t) => !signed.has(t.id)).map((t) => ({ key: `contract_unsigned:treatment:${t.id}`, type: 'contract_unsigned', patient: { id: t.patient_id, name: nameOf(t) }, day: null, detail: t.service, staff_id: t.clinician_id, ref: { treatment_id: t.id } }));
}

/** Installments of active plans past their due day and not fully paid (a held cheque covers, decisions/0327). */
async function overdueInstallments(conn: Conn, clinicId: number, today: IsoDate): Promise<Gap[]> {
    const rows = await conn
        .selectFrom('plan_installments as i')
        .innerJoin('payment_plans as pl', 'pl.id', 'i.plan_id')
        .innerJoin('patients as p', 'p.id', 'pl.patient_id')
        .select((eb) => ['i.id', 'i.due_on', 'i.amount', 'pl.title', 'pl.treatment_id', 'p.id as patient_id', 'p.first_name', 'p.last_name', eb.fn.coalesce(eb.selectFrom('payments as pay').select((e) => e.fn.sum<number>('pay.amount').as('s')).whereRef('pay.installment_id', '=', 'i.id').where('pay.status', 'in', COVERING_STATUSES), eb.lit(0)).as('paid')])
        .where('i.clinic_id', '=', clinicId)
        .where('pl.status', '=', 'active')
        .where('i.due_on', '<', today)
        .orderBy('i.due_on')
        .execute();
    return rows
        .filter((r) => Number(r.paid) < r.amount)
        .map((r) => ({ key: `installment_overdue:installment:${r.id}`, type: 'installment_overdue', patient: { id: r.patient_id, name: nameOf(r) }, day: r.due_on, detail: `${(r.amount - Number(r.paid)).toLocaleString('fa-IR')} ریال · ${r.title}`, staff_id: null, ref: r.treatment_id ? { treatment_id: r.treatment_id } : {} }));
}

/**
 * Patients under treatment without a national code or a mobile: contracts, receipts and SMS need them.
 * A consultee (no file number) has a light record and is not asked for these (decisions/0135).
 */
function incompleteDetails(treatments: TreatmentRow[]): Gap[] {
    const seen = new Set<number>();
    return treatments.flatMap((t): Gap[] => {
        if (seen.has(t.patient_id) || !t.file_no) return [];
        seen.add(t.patient_id);
        const missing = [...(!t.national_code ? ['کد ملی'] : []), ...(!t.mobile ? ['موبایل'] : [])];
        return missing.length ? [{ key: `patient_details:patient:${t.patient_id}`, type: 'patient_details', patient: { id: t.patient_id, name: nameOf(t) }, day: null, detail: `بدون ${missing.join(' و ')}`, staff_id: null, ref: {} }] : [];
    });
}

/**
 * Sent letters that wait for a reply (`reply_kind` not none) and got none in LETTER_WAIT_DAYS, still
 * open (owner's design 2026-10-27: an unanswered referral is a completion gap). The clinic fills it by
 * getting the reply or by closing the letter with a reason (decisions/0089).
 */
async function unansweredLetters(conn: Conn, clinicId: number, today: IsoDate): Promise<Gap[]> {
    const rows = await conn
        .selectFrom('letters as l')
        .innerJoin('patients as p', 'p.id', 'l.patient_id')
        .select(['l.id', 'l.subject', 'l.sent_at', 'l.clinician_id', 'l.treatment_id', 'l.recipient_name', 'l.recipient_specialty', 'p.id as patient_id', 'p.first_name', 'p.last_name'])
        .where('l.clinic_id', '=', clinicId)
        .where('l.status', 'in', ['sent', 'opened', 'acknowledged'])
        .where('l.reply_kind', '!=', 'none')
        .where('l.sent_at', '<', zonedInstant(addDays(today, -LETTER_WAIT_DAYS), 0))
        .execute();
    return rows.map((r) => ({
        key: `letter_unanswered:letter:${r.id}`,
        type: 'letter_unanswered',
        patient: { id: r.patient_id, name: nameOf(r) },
        day: r.sent_at ? localDate(r.sent_at) : null,
        detail: [r.subject, r.recipient_name || r.recipient_specialty].filter(Boolean).join(' · '),
        staff_id: r.clinician_id,
        ref: { letter_id: r.id, ...(r.treatment_id ? { treatment_id: r.treatment_id } : {}) },
    }));
}

/**
 * Every gap of the clinic by the rules the clinic switched on, before anyone's answers or rights.
 * `today` defaults to the clinic's today. No side effects.
 */
export async function clinicGaps(clinicId: number, today: IsoDate = localDate()): Promise<Gap[]> {
    const conn = db();
    const on = new Set<GapType>(await policy(clinicId, 'completion.gaps', {}, conn));
    const since = addDays(today, -VISIT_WINDOW_DAYS);
    const needsTreatments = on.has('document_missing') || on.has('contract_unsigned') || on.has('patient_details');
    const treatments = needsTreatments ? await activeTreatmentRows(conn, clinicId) : [];
    const parts = await Promise.all([
        on.has('visit_unrecorded') ? unrecordedVisits(conn, clinicId, since) : [],
        on.has('session_unsigned') ? unsignedSessions(conn, clinicId, since, today) : [],
        on.has('document_missing') ? missingDocuments(clinicId, treatments) : [],
        on.has('contract_unsigned') ? unsignedContracts(conn, clinicId, treatments) : [],
        on.has('installment_overdue') ? overdueInstallments(conn, clinicId, today) : [],
        on.has('patient_details') ? incompleteDetails(treatments) : [],
        on.has('letter_unanswered') ? unansweredLetters(conn, clinicId, today) : [],
    ]);
    return parts.flat();
}

/**
 * Whether this person owns a gap: the rule's permission, and for clinical gaps the doctor's own
 * (an unrecorded visit also for someone who drafts and is not a doctor: the assistant at the chair).
 */
export function ownsGap(user: AuthUser, gap: Gap): boolean {
    if (!user.can(GAP_TYPES[gap.type].permission)) return false;
    const m = user.clinic!;
    if (gap.type === 'session_unsigned') return m.isClinician && gap.staff_id === m.staffId;
    if (gap.type === 'visit_unrecorded' || gap.type === 'letter_unanswered') return !m.isClinician || gap.staff_id === m.staffId;
    return true;
}

/** The answers in force today, by gap key. */
async function marksInForce(clinicId: number, today: IsoDate) {
    const rows = await db().selectFrom('completion_marks').select(['gap_key', 'mark', 'until']).where('clinic_id', '=', clinicId).execute();
    return new Map(rows.filter((r) => r.mark === 'not_applicable' || (r.until && r.until > today)).map((r) => [r.gap_key, r]));
}

/** The clinic's gaps less those answered «مورد ندارد» or «بعداً» (for anyone, before rights). No side effects. */
export async function openGaps(clinicId: number, today: IsoDate = localDate()): Promise<Gap[]> {
    const [all, marks] = await Promise.all([clinicGaps(clinicId, today), marksInForce(clinicId, today)]);
    return all.filter((g) => !marks.has(g.key));
}

/**
 * This person's open gaps: the clinic's, less those answered, less those they do not own. Result: the
 * gaps (oldest day last) and a count per rule. No side effects.
 */
export async function myGaps(user: AuthUser, today: IsoDate = localDate()): Promise<{ gaps: Gap[]; counts: Record<GapType, number> }> {
    const gaps = (await openGaps(user.clinic!.clinicId, today)).filter((g) => ownsGap(user, g));
    const counts = Object.fromEntries(TYPES.map((t) => [t, gaps.filter((g) => g.type === t).length])) as Record<GapType, number>;
    return { gaps, counts };
}

const markSchema = z.object({
    key: z.string().max(80),
    mark: z.enum(['not_applicable', 'later']),
    until: z.string().refine(isIsoDate, 'تاریخ درست نیست.').optional(),
    reason: z.string().trim().max(300).optional(),
});

/**
 * Answer one of this person's gaps: «مورد ندارد» with a reason, or «بعداً» until a later day. A new
 * answer replaces an earlier one. Throws 404 for a gap that is not open and theirs, 422 without a
 * reason or a future day. Side effect: audit `completion.marked`.
 */
export async function markGap(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(markSchema, input);
    const today = localDate();
    if (v.mark === 'not_applicable' && !v.reason) throw new ValidationError({ reason: 'دلیل را بنویسید.' });
    if (v.mark === 'later' && (!v.until || v.until <= today)) throw new ValidationError({ until: 'روزی بعد از امروز را انتخاب کنید.' });
    const gap = (await myGaps(user, today)).gaps.find((g) => g.key === v.key);
    if (!gap) throw new HttpError(404);
    const values = { mark: v.mark, until: v.mark === 'later' ? v.until! : null, reason: v.reason || null, created_by: user.id, created_at: new Date() };
    await db().insertInto('completion_marks').values({ clinic_id: clinicId, gap_key: v.key, ...values }).onDuplicateKeyUpdate(values).execute();
    await audit('completion.marked', { type: 'patient', id: gap.patient.id }, { key: v.key, mark: v.mark, until: values.until, reason: values.reason });
}
