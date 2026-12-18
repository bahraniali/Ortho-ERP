import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { isIsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { lab, LabError, LabUnavailable } from '../lab/client.js';
import { labActorFor } from './actor.js';
import { appAdviceOfPatient, appTypeOfPatient } from '../services/treatmentAdvice.js';
import { adoptLabStartingList, startingInstructions, type Instruction } from './instructions.js';
import { coreDecides } from './modules.js';
import { appBillingBlocked, noteActive } from './usage.js';

/**
 * Patients in the app («اپلیکیشن بیمار»): a clinic patient is attached once to a lab account, then the lab holds the
 * app data and this side keeps the ids. Everything here goes through the clinic API (docs/lab-api.md, `/patients`).
 *
 * Rules it guarantees (decisions/0389, owner's go 2026-12-18): one app account belongs to one patient record of a
 * clinic (unique key `patients_app_link`); the lab finds the account by the record (`clinic_patient_id`), never by
 * the mobile alone, so two children of one parent get two accounts; an answer that hands back an account another
 * record here already holds is refused, never written over it; links the migration found shared stay recorded
 * (`app_link_conflict` = the record's id) but sign no one in until staff detach them.
 * Never: match a patient to an app account by mobile.
 */

export const TREATMENT_TYPES = ['aligner', 'fixed', 'retainer', 'removable_kids'] as const;
export type TreatmentType = (typeof TREATMENT_TYPES)[number];
export const TREATMENT_LABELS: Record<TreatmentType, string> = { fixed: 'ثابت', aligner: 'الاینر', retainer: 'ریتینر', removable_kids: 'پلاک کودک' };

const optInt = (min: number, max: number) => z.coerce.number().int().min(min).max(max).nullable().optional();
const optDate = z.string().nullable().optional().refine((v) => !v || isIsoDate(v), 'تاریخ معتبر نیست.');

/** The lab's choices (its `BRUSH_CHOICES`, `ELASTIC_CHOICES`, `NIGHT_CHOICES` in domain/patient). */
const BRUSH_MINUTES = [2, 3, 4];
const NIGHTS = [1, 2, 3, 4, 5, 6, 7];
/**
 * Hours a day for a full-time retainer: the lab's own default for an "hours" stage (its PatientAppCard),
 * so a plan set here reads the same in the lab's panel.
 */
const FULL_TIME_HOURS = 22;

const oneOf = (choices: number[], message: string) => z.coerce.number().int().refine((v) => choices.includes(v), message).nullable().optional();

/**
 * The plan as the clinic's form sends it. Elastics are changes a day (1–6) or none, as the lab counts them;
 * the retainer is the form's simple choice, turned into the lab's stages by `toLabPlan`.
 */
export const planSchema = z.object({
    treatment_type: z.enum(TREATMENT_TYPES),
    aligner_total: optInt(1, 200),
    aligner_days: optInt(3, 60),
    stage_anchor: optInt(1, 200),
    stage_anchor_date: optDate,
    brush_minutes: oneOf(BRUSH_MINUTES, 'زمان مسواک ۲، ۳ یا ۴ دقیقه است.'),
    elastics: optInt(1, 6),
    screw_turns: optInt(0, 14),
    retainer_plan: z.enum(['full_time', 'nights']).nullable().optional(),
    retainer_nights: oneOf(NIGHTS, 'شب در هفته بین ۱ و ۷ است.'),
    kids_since: optDate,
});
export type Plan = z.infer<typeof planSchema>;

/** One stage of the lab's retainer plan (its domain/patient/retainer.ts). */
interface RetainerStage {
    hours: number | null;
    nights: number | null;
    weeks: number | null;
}

/** The plan in the lab's shape (docs/lab-api.md): the retainer as one open-ended stage. */
export type LabPlan = Omit<Plan, 'retainer_plan' | 'retainer_nights'> & { retainer_plan?: RetainerStage[] };

/** Keep only the fields that mean something for the chosen treatment, so the lab never sees stale ones. */
function trimPlan(p: Plan): Plan {
    const keep: Record<TreatmentType, Array<keyof Plan>> = {
        aligner: ['aligner_total', 'aligner_days', 'stage_anchor', 'stage_anchor_date', 'brush_minutes', 'elastics', 'kids_since'],
        fixed: ['brush_minutes', 'elastics', 'kids_since'],
        retainer: ['retainer_plan', 'retainer_nights', 'brush_minutes', 'kids_since'],
        removable_kids: ['screw_turns', 'brush_minutes', 'kids_since'],
    };
    const out: Plan = { treatment_type: p.treatment_type };
    for (const k of keep[p.treatment_type]) if (p[k] !== undefined && p[k] !== null) (out as Record<string, unknown>)[k] = p[k];
    if (p.treatment_type === 'aligner' && !out.aligner_total) throw ValidationError.of('aligner_total', 'تعداد الاینرها را وارد کنید.');
    return out;
}

/**
 * The trimmed form plan in the lab's shape. The lab keeps a retainer as stages (`hours` a day or `nights`
 * a week); the clinic's form offers one stage, so it goes as a single stage without an end.
 */
export function toLabPlan(input: unknown): LabPlan {
    const { retainer_plan, retainer_nights, ...rest } = trimPlan(parse(planSchema, input));
    if (rest.treatment_type !== 'retainer') return rest;
    const stage: RetainerStage = retainer_plan === 'full_time' ? { hours: FULL_TIME_HOURS, nights: null, weeks: null } : { hours: null, nights: retainer_nights ?? 7, weeks: null };
    return { ...rest, retainer_plan: [stage] };
}

/**
 * The lab's error keys as the plan form's fields: inside an attach body the lab prefixes them with `plan.`,
 * and its retainer check reports on `plan` itself (found by the phase-4 end-to-end run, 2026-10-26).
 */
function formFields(fields: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, message] of Object.entries(fields)) out[key === 'plan' ? 'retainer_plan' : key.replace(/^plan\./, '')] = message;
    return out;
}

/** Turn the lab's answers into this app's errors. No lab payload is logged (it may carry patient data). */
export function labFailure(e: unknown): never {
    if (e instanceof LabUnavailable) throw new HttpError(503, 'ارتباط با سرور اپلیکیشن برقرار نشد. کمی بعد دوباره تلاش کنید.');
    if (e instanceof LabError) {
        if (e.status === 409 && e.code === 'no_capacity') throw new ValidationError({ capacity: 'ظرفیت پکیج اپلیکیشن شما پر است. برای افزودن این بیمار پکیج بخرید؛ تا آن زمان بیمار با حساب شخصی خود کار می‌کند.' });
        if (e.status === 422) throw new ValidationError(Object.keys(e.fields).length ? formFields(e.fields) : { _: 'اطلاعات ارسالی برای اپلیکیشن معتبر نیست.' });
        if (e.status === 404) throw new HttpError(404, 'این بیمار در اپلیکیشن پیدا نشد.');
        if (e.status === 403) throw new HttpError(403, 'این کار برای نقش شما در اپلیکیشن مجاز نیست.');
        throw new HttpError(502, 'سرور اپلیکیشن درخواست را نپذیرفت.');
    }
    throw e;
}

/**
 * The clinic's patient `id` with its app link fields, for the user's clinic only. Throws HttpError
 * 404 for a patient of another clinic or none.
 */
export async function clinicPatient(user: AuthUser, id: number) {
    const p = await db()
        .selectFrom('patients')
        .select(['id', 'clinic_id', 'first_name', 'last_name', 'mobile', 'app_account_id', 'app_link_conflict', 'app_doctor_user_id', 'app_treatment_type', 'app_attached_at'])
        .where('id', '=', id)
        .where('clinic_id', '=', user.clinic!.clinicId)
        .executeTakeFirst();
    if (!p) throw new HttpError(404);
    return p;
}

/** The row the lab returns for one patient (docs/lab-api.md, GET /patients). */
export interface LabPatientRow {
    account_id: number;
    clinic_patient_id: number | null;
    name: string;
    mobile: string;
    treatment_type: string | null;
    plan_source: 'order' | 'clinic' | 'self';
    tier: 'full' | 'basic';
    wear_hours_7d: number | null;
    last_photo_at: string | null;
    unread_messages: number;
    open_incidents: number;
    last_seen_at: string | null;
    finished_at: string | null;
}
export interface Capacity {
    total: number;
    used: number;
    free_aligner: number;
}

/**
 * Put the patient in the app with a plan. A plan without a treatment type takes the one their treatment is
 * connected to («به اپ بیمار وصل شود», decisions/0289); a patient with no such treatment must name it.
 */
export async function attachPatient(user: AuthUser, patientId: number, input: unknown): Promise<{ account_id: number; invited: boolean; tier: string }> {
    const p = await clinicPatient(user, patientId);
    const plan = toLabPlan(await withTreatmentType(user.clinic!.clinicId, p.id, input));
    if (p.app_account_id) throw ValidationError.of('_', 'این بیمار قبلاً به اپلیکیشن متصل شده است.');
    if (!p.mobile) throw ValidationError.of('mobile', 'بیمار شماره موبایل ندارد؛ ابتدا موبایل را در پرونده ثبت کنید.');
    const clinicId = user.clinic!.clinicId;
    if (await appBillingBlocked(clinicId)) throw ValidationError.of('_', 'هزینهٔ اپلیکیشن بیمار در ماه گذشته از کیف پول کم نشد. کیف پول مطب را شارژ کنید تا بیمار تازه اضافه شود.');
    // Once Core decides, the clinic pays per active patient through Core and the lab needs no package seat (decisions/0019).
    const { core_account_id } = await db().selectFrom('clinics').select('core_account_id').where('id', '=', clinicId).executeTakeFirstOrThrow();
    const billing = coreDecides(core_account_id) ? 'clinic' : 'lab';
    const actor = await labActorFor(user);
    const instructions = await startingInstructions(clinicId, p.id, await appAdviceOfPatient(clinicId, p.id), user.id);
    let r: { account_id: number; invited: boolean; tier: string; lab_case?: boolean; instructions?: Instruction[] };
    try {
        r = await lab(actor).post('/patients/attach', { clinic_patient_id: p.id, mobile: p.mobile, name: `${p.first_name} ${p.last_name}`, locale: 'fa', treatment_type: plan.treatment_type, plan, billing, instructions });
    } catch (e) {
        labFailure(e);
    }
    await keepAccountOwnLink(clinicId, p.id, r.account_id);
    try {
        await db()
            .updateTable('patients')
            .set({ app_account_id: r.account_id, app_link_conflict: 0, app_doctor_user_id: actor.doctorUserId, app_treatment_type: plan.treatment_type, app_attached_at: new Date(), app_finished_at: null, updated_at: new Date() })
            .where('id', '=', p.id)
            .execute();
    } catch (e) {
        // Another attach of the same account won the race: the unique key keeps the first record's link.
        if (isDuplicateKey(e)) await keepAccountOwnLink(clinicId, p.id, r.account_id);
        throw e;
    }
    await noteActive(clinicId, p.id, !!r.lab_case);
    await adoptLabStartingList(clinicId, p.id, instructions, r.instructions, user.id);
    await audit('app.attached', { type: 'patient', id: p.id }, { account_id: r.account_id, treatment_type: plan.treatment_type, invited: r.invited, tier: r.tier });
    return r;
}

/** MariaDB's duplicate-key error (ER_DUP_ENTRY). */
const isDuplicateKey = (e: unknown) => (e as { errno?: number })?.errno === 1062;

/**
 * Refuse an app account another record of this clinic already holds (decisions/0389): a lab that still keys accounts
 * by mobile hands a second child the first child's account, and writing it here would let one see the other's file.
 * Throws ValidationError on `_` naming the record that holds it. Side effect: audit `app.attach_conflict` (ids only).
 */
async function keepAccountOwnLink(clinicId: number, patientId: number, accountId: number): Promise<void> {
    const holder = await db()
        .selectFrom('patients')
        .select(['id', 'first_name', 'last_name'])
        .where('clinic_id', '=', clinicId)
        .where('app_account_id', '=', accountId)
        .where('id', '!=', patientId)
        .executeTakeFirst();
    if (!holder) return;
    await audit('app.attach_conflict', { type: 'patient', id: patientId }, { account_id: accountId, held_by: holder.id });
    throw ValidationError.of('_', `اپلیکیشن برای این بیمار حساب جدا نساخت و حساب «${holder.first_name} ${holder.last_name}» را برگرداند؛ اتصال انجام نشد. با پشتیبانی ارتو تماس بگیرید.`);
}

/**
 * The other records of this clinic with the same mobile that already have the app, by name, for the warning before
 * linking («این شماره برای … هم اپ دارد», decisions/0389). Empty when the patient has no mobile. This clinic only.
 */
export async function appSiblingsOnMobile(clinicId: number, patientId: number): Promise<string[]> {
    const p = await db().selectFrom('patients').select('mobile').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p?.mobile) return [];
    const rows = await db()
        .selectFrom('patients')
        .select(['first_name', 'last_name'])
        .where('clinic_id', '=', clinicId)
        .where('mobile', '=', p.mobile)
        .where('id', '!=', patientId)
        .where('app_account_id', 'is not', null)
        .orderBy('id')
        .execute();
    return rows.map((r) => `${r.first_name} ${r.last_name}`);
}

/** The plan with the treatment's app type filled in when the form left it out (decisions/0289). */
async function withTreatmentType(clinicId: number, patientId: number, input: unknown): Promise<unknown> {
    const plan = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    if (plan.treatment_type) return plan;
    return { ...plan, treatment_type: (await appTypeOfPatient(clinicId, patientId)) ?? undefined };
}

export async function updatePlan(user: AuthUser, patientId: number, input: unknown): Promise<void> {
    const plan = toLabPlan(input);
    const p = await clinicPatient(user, patientId);
    if (!p.app_account_id) throw ValidationError.of('_', 'این بیمار به اپلیکیشن متصل نیست.');
    try {
        await lab(await labActorFor(user, p)).put(`/patients/${p.app_account_id}/plan`, plan);
    } catch (e) {
        labFailure(e);
    }
    await db().updateTable('patients').set({ app_treatment_type: plan.treatment_type, updated_at: new Date() }).where('id', '=', p.id).execute();
    await audit('app.plan_updated', { type: 'patient', id: p.id }, { treatment_type: plan.treatment_type });
}

/** Treatment over: the lab frees the package seat and moves the account to retainer mode. The link stays. */
export async function finishTreatment(user: AuthUser, patientId: number): Promise<void> {
    const p = await clinicPatient(user, patientId);
    if (!p.app_account_id) throw ValidationError.of('_', 'این بیمار به اپلیکیشن متصل نیست.');
    try {
        await lab(await labActorFor(user, p)).put(`/patients/${p.app_account_id}/finish`, {});
    } catch (e) {
        labFailure(e);
    }
    // No longer an active patient from next month on (this month stays counted).
    await db().updateTable('patients').set({ app_finished_at: new Date(), updated_at: new Date() }).where('id', '=', p.id).execute();
    await audit('app.finished', { type: 'patient', id: p.id }, { account_id: p.app_account_id });
}

/** Unlink: the account becomes personal on the lab (data kept); this side forgets the ids. */
export async function detachPatient(user: AuthUser, patientId: number): Promise<void> {
    const p = await clinicPatient(user, patientId);
    if (!p.app_account_id) throw ValidationError.of('_', 'این بیمار به اپلیکیشن متصل نیست.');
    try {
        await lab(await labActorFor(user, p)).del(`/patients/${p.app_account_id}/link`);
    } catch (e) {
        if (!(e instanceof LabError && e.status === 404)) labFailure(e);
    }
    await db().updateTable('patients').set({ app_account_id: null, app_link_conflict: 0, app_doctor_user_id: null, app_treatment_type: null, app_attached_at: null, app_finished_at: null, updated_at: new Date() }).where('id', '=', p.id).execute();
    await audit('app.detached', { type: 'patient', id: p.id }, { account_id: p.app_account_id });
}

export interface AppPatientListRow extends LabPatientRow {
    /** This clinic's patient id and name (the lab's copy of the name is not trusted over the record here). */
    patient_id: number | null;
    doctor: string | null;
}

/**
 * Every app patient of this clinic: the lab answers per doctor, so one call is made for each clinician
 * who has attached patients (plus the acting doctor), and the rows are joined to this clinic's records.
 * Capacity is the acting doctor's.
 */
export async function listAppPatients(user: AuthUser): Promise<{ patients: AppPatientListRow[]; capacity: Capacity }> {
    const clinicId = user.clinic!.clinicId;
    const local = await db()
        .selectFrom('patients')
        .select(['id', 'first_name', 'last_name', 'app_account_id', 'app_doctor_user_id'])
        .where('clinic_id', '=', clinicId)
        .where('app_account_id', 'is not', null)
        .execute();
    const main = await labActorFor(user);
    const doctorIds = [...new Set([main.doctorUserId, ...local.map((p) => p.app_doctor_user_id).filter((x): x is number => !!x)])];
    const actors = [main, ...(await Promise.all(doctorIds.filter((id) => id !== main.doctorUserId).map((id) => labActorFor(user, { app_doctor_user_id: id }))))];
    const doctorNames = new Map(actors.map((a) => [a.doctorUserId, a.doctor.name]));
    const byAccount = new Map<number, LabPatientRow & { doctorUserId: number }>();
    let capacity: Capacity = { total: 0, used: 0, free_aligner: 0 };
    for (const a of actors) {
        let r: { patients: LabPatientRow[]; capacity: Capacity };
        try {
            r = await lab(a).get('/patients');
        } catch (e) {
            labFailure(e);
        }
        if (a === main) capacity = r.capacity;
        for (const row of r.patients) if (!byAccount.has(row.account_id)) byAccount.set(row.account_id, { ...row, doctorUserId: a.doctorUserId });
    }
    const byId = new Map(local.map((p) => [p.id, p]));
    const byAcc = new Map(local.map((p) => [p.app_account_id, p]));
    const patients: AppPatientListRow[] = [...byAccount.values()].map(({ doctorUserId, ...row }) => {
        const mine = byAcc.get(row.account_id) ?? (row.clinic_patient_id ? byId.get(row.clinic_patient_id) : undefined);
        return { ...row, patient_id: mine?.id ?? null, name: mine ? `${mine.first_name} ${mine.last_name}` : row.name, doctor: doctorNames.get(doctorUserId) ?? null };
    });
    patients.sort((a, b) => (b.open_incidents - a.open_incidents) || (b.unread_messages - a.unread_messages) || a.name.localeCompare(b.name, 'fa'));
    return { patients, capacity };
}

/** The card on the patient page: the lab's overview of the account. */
export async function appPatientCard(user: AuthUser, patientId: number): Promise<Record<string, unknown>> {
    const p = await clinicPatient(user, patientId);
    if (!p.app_account_id) throw new HttpError(404, 'این بیمار به اپلیکیشن متصل نیست.');
    try {
        const data = await lab(await labActorFor(user, p)).get<Record<string, unknown>>(`/patients/${p.app_account_id}`);
        return { ...data, account_id: p.app_account_id, treatment_type: p.app_treatment_type, attached_at: p.app_attached_at };
    } catch (e) {
        labFailure(e);
    }
}
