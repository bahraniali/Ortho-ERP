/**
 * «ادامه با درمان دیگر» from a session (decisions/0313; the rules are in referrals.ts's header): the doctor's form adds a
 * row of the patient's file, refers the patient to a colleague or another clinic, or both, and the page's choices.
 * Never: move money, write a letter, or read another clinic's records.
 */
import { db, transaction, type Tx } from '../../db/index.js';
import { toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { bookingTaskRef } from '../bpms/advance.js';
import { FDI_TEETH } from '../clinical/catalogue.js';
import type { AuthUser } from '../identity/users.js';
import { closeTasks, createTask } from '../tasks/tasks.js';
import { followUpRef } from './fileRows.js';
import { startTreatmentPlan } from './planStart.js';
import { addFileRow, planServices } from './plans.js';
import { closeReferralTasks, openStages, patientReferrals, taskRef, type ReferralView } from './referrals.js';

/** Days until reception asks whether the external referral was done (decided by the development team under the owner's go 2026-11-11; to review). */
export const FOLLOW_UP_DAYS = 14;

const continueSchema = z
    .object({
        who: z.enum(['self', 'colleague', 'external']),
        service_id: z.coerce.number().int().positive().nullish(),
        teeth: z.array(z.coerce.number().int()).max(32).default([]),
        clinician_id: z.coerce.number().int().positive().nullish(),
        to_name: z.string().trim().max(160).nullish(),
        start_now: z.boolean().default(false),
        returns: z.boolean().default(false),
        note: z.string().trim().max(500).nullish(),
    })
    .superRefine((v, ctx) => {
        if (v.who !== 'external' && !v.service_id) ctx.addIssue({ code: 'custom', path: ['service_id'], message: 'درمان را انتخاب کنید.' });
        if (v.who === 'external' && !v.service_id && !v.note) ctx.addIssue({ code: 'custom', path: ['note'], message: 'بنویسید بیمار برای چه کاری ارجاع می‌شود.' });
        if (v.who === 'colleague' && !v.clinician_id) ctx.addIssue({ code: 'custom', path: ['clinician_id'], message: 'همکار را انتخاب کنید.' });
        if (v.who === 'external' && !v.to_name) ctx.addIssue({ code: 'custom', path: ['to_name'], message: 'نام متخصص یا مطب را بنویسید.' });
        if (v.teeth.some((t) => !FDI_TEETH.includes(t))) ctx.addIssue({ code: 'custom', path: ['teeth'], message: 'شمارهٔ دندان معتبر نیست.' });
    });

/** Whether this person may continue a session with another treatment: a doctor or the manager (owner's go 2026-11-11). */
export const mayContinue = (user: AuthUser): boolean => !!user.clinic && (user.clinic.isClinician || user.clinic.role === 'owner');

/** What `continueFromSession` made, for the page's message. */
export interface Continued { rowId: number | null; referralId: number | null; started: boolean }

/**
 * «ادامه با درمان دیگر» from one session (see the module's rules). Input: `{who, service_id, teeth, clinician_id,
 * to_name, start_now, returns, note}`. Errors: 404 another clinic's or an unknown session; 403 for someone who is not a
 * doctor or the manager; 422 `session` for a session without a treatment, on the fields above, and on the start's own
 * fields when «همین حالا» cannot start the row (nothing is kept then). Side effects: the file's row, the referral, their
 * tasks, the referring treatment's booking task closed while it waits, the treatment started; audit `treatment.continued`.
 */
export async function continueFromSession(user: AuthUser, sessionId: number, input: unknown): Promise<Continued> {
    const clinicId = user.clinic!.clinicId;
    const s = await db().selectFrom('clinical_sessions').select(['id', 'patient_id', 'treatment_id']).where('id', '=', sessionId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    if (!mayContinue(user)) throw new HttpError(403, 'ادامهٔ درمان با پزشک است.');
    const c = parse(continueSchema, input);
    if (!s.treatment_id) throw ValidationError.of('session', 'این جلسه به درمانی وصل نیست.');
    const fromTreatment = s.treatment_id;
    const teeth = [...new Set(c.teeth)].sort((a, b) => a - b);
    const made = await transaction(async (tx) => {
        const service = c.service_id ? await tx.selectFrom('services').select(['id', 'name']).where('id', '=', c.service_id).where('clinic_id', '=', clinicId).executeTakeFirst() : null;
        if (c.service_id && !service) throw ValidationError.of('service_id', 'این درمان در مطب نیست.');
        const what = `${service?.name ?? c.note ?? ''}${teeth.length ? ` دندان ${teeth.join('، ')}` : ''}`.slice(0, 160);
        const doctor = c.who === 'colleague' ? c.clinician_id! : user.clinic!.isClinician ? user.clinic!.staffId : null;
        const row = c.who === 'external' ? null : await addFileRow(tx, user, s.patient_id, { service_id: service!.id, clinician_id: doctor, teeth }, c.start_now ? 'accepted' : 'proposed');
        if (row && !c.start_now) await createTask({ clinicId, patientId: s.patient_id, source: 'process', sourceRef: followUpRef(row.rowId), title: `درمان تازه در پرونده: ${what}`, body: `${user.name} در جلسه اضافه کرد؛ قیمت را با بیمار هماهنگ و درمان را شروع کنید.${c.note ? ` ${c.note}` : ''}`, role: 'reception', link: `/patients/${s.patient_id}/plan` }, tx);
        const referralId = c.who === 'self' ? null : await referOut(tx, user, { patientId: s.patient_id, fromTreatment, sessionId, serviceId: service?.id ?? null, what, teeth, toKind: c.who, toStaffId: c.who === 'colleague' ? doctor : null, toName: c.to_name ?? null, rowId: row?.rowId ?? null, returns: c.returns, note: c.note ?? null });
        await audit('treatment.continued', { type: 'treatment', id: fromTreatment }, { session: sessionId, who: c.who, service: service?.id ?? null, teeth, row: row?.rowId ?? null, referral: referralId, returns: c.returns, start_now: c.start_now }, tx);
        return { row, referralId };
    });
    if (!made.row || !c.start_now) return { rowId: made.row?.rowId ?? null, referralId: made.referralId, started: false };
    try {
        await startTreatmentPlan(user, made.row.bundleId, { rows: [made.row.rowId], zero_price_ok: true });
    } catch (e) {
        // «همین حالا» is one step: a row that cannot start leaves nothing behind, and the doctor reads why.
        await undoContinue(clinicId, made.row.rowId, made.referralId);
        throw e;
    }
    return { rowId: made.row.rowId, referralId: made.referralId, started: true };
}

/** The referral row and its first task, in the caller's transaction; the referring treatment's booking task waits with it. */
async function referOut(tx: Tx, user: AuthUser, r: { patientId: number; fromTreatment: number; sessionId: number; serviceId: number | null; what: string; teeth: number[]; toKind: 'colleague' | 'external'; toStaffId: number | null; toName: string | null; rowId: number | null; returns: boolean; note: string | null }): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const ins = await tx
        .insertInto('treatment_referrals')
        .values({ clinic_id: clinicId, patient_id: r.patientId, from_treatment_id: r.fromTreatment, session_id: r.sessionId, from_staff_id: user.clinic!.staffId ?? null, service_id: r.serviceId, what: r.what, teeth: r.teeth.length ? toJson(r.teeth) : null, to_kind: r.toKind, to_staff_id: r.toStaffId, to_name: r.toName, row_id: r.rowId, returns: r.returns ? 1 : 0, note: r.note, created_by: user.id })
        .executeTakeFirstOrThrow();
    const id = Number(ins.insertId);
    const back = r.returns ? ' بعد از آن بیمار برای ادامه پیش همین پزشک برمی‌گردد.' : '';
    if (r.toKind === 'colleague' && r.toStaffId) await createTask({ clinicId, patientId: r.patientId, staffId: r.toStaffId, source: 'process', sourceRef: taskRef(id, 'colleague'), title: `ارجاع از ${user.name}: ${r.what}`, body: `${r.note ?? ''}${back}`.trim() || null, link: `/patients/${r.patientId}` }, tx);
    if (r.toKind === 'external') await createTask({ clinicId, patientId: r.patientId, source: 'process', sourceRef: taskRef(id), title: `پیگیری ارجاع: ${r.what} (${r.toName})`, body: `بپرسید کار انجام شد یا نه؛ وقتی انجام شد این کار را ببندید.${back}`, role: 'reception', dueAt: new Date(Date.now() + FOLLOW_UP_DAYS * 86400_000), link: `/patients/${r.patientId}` }, tx);
    // The referring treatment's next visit waits for a returning referral: its booking task comes back with the return.
    if (r.returns) for (const sid of await openStages(tx, r.fromTreatment)) await closeTasks(tx, { clinicId, sourceRef: bookingTaskRef(sid), doneBy: user.id });
    return id;
}

/** Take back what a failed «همین حالا» wrote: the row, the referral and their tasks (nothing was started). */
async function undoContinue(clinicId: number, rowId: number, referralId: number | null): Promise<void> {
    await transaction(async (tx) => {
        await tx.deleteFrom('treatment_plan_rows').where('id', '=', rowId).where('clinic_id', '=', clinicId).where('treatment_id', 'is', null).execute();
        await closeTasks(tx, { clinicId, sourceRef: followUpRef(rowId), doneBy: null });
        if (!referralId) return;
        await closeReferralTasks(tx, clinicId, referralId, null);
        await tx.deleteFrom('treatment_referrals').where('id', '=', referralId).where('clinic_id', '=', clinicId).execute();
    });
}

/** What «ادامه با درمان دیگر» offers on a session's page. */
export interface ContinueOptions {
    services: Array<{ id: number; name: string; needs_teeth: boolean }>;
    colleagues: Array<{ id: number; name: string }>;
    /** The referrals already made from this treatment. */
    referrals: ReferralView[];
}

/**
 * The page's choices for a session of this treatment: the treatments a file row can be, the clinic's doctors and
 * providers (staff marked «درمانگر»), and the referrals made from it so far. Null for someone who may not continue a
 * session. No side effects.
 */
export async function continueOptions(user: AuthUser, patientId: number, treatmentId: number): Promise<ContinueOptions | null> {
    if (!mayContinue(user)) return null;
    const clinicId = user.clinic!.clinicId;
    const [services, colleagues, referrals] = await Promise.all([
        planServices(db(), clinicId),
        db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).orderBy('u.name').execute(),
        patientReferrals(clinicId, patientId),
    ]);
    return {
        services: services.map((s) => ({ id: s.id, name: s.name, needs_teeth: !!s.needs_teeth })),
        colleagues: colleagues.filter((c) => c.id !== user.clinic!.staffId),
        referrals: referrals.filter((r) => r.from_treatment_id === treatmentId).map(({ from_treatment_id: _f, ...r }) => r),
    };
}
