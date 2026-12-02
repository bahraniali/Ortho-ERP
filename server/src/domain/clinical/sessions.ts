/**
 * Clinical sessions (phase 2.1, decisions/0057): what was done for a patient in one visit, for one
 * treatment, as a list of actions. The unit, the doctor's queue and the patient file all open the same
 * session, because a visit has one session per treatment (a unique key, opened by get-or-create).
 *
 * Guarantees:
 * - one session per (visit, treatment); a walk-in without a treatment has one general session;
 * - a session is opened only for an open visit of this clinic and only for that patient's own active
 *   treatment; it remembers the treatment's active stage at that moment;
 * - an action is one of its treatment's own actions (decisions/0288; the clinic's published catalogue without a
 *   treatment, decisions/0058), its details checked against that version and sealed (APP_KEY) like every
 *   clinical note; actions are hidden, never deleted;
 * - every change bumps `version`, so the signature can refuse a stale screen;
 * - the doctor's signature (phase 2.5, decisions/0061) is what moves the treatment's stage on, once:
 *   a signed session changes only through an amendment, which keeps the text it replaced; it also
 *   turns the signed actions into the patient's instructions and app reminders (decisions/0063) and
 *   takes what they used from stock (decisions/0096);
 * - viewing a session shows medical alerts, so it is audited like opening the patient (`patient.viewed`).
 * Never: move a stage other than by `signSession`; read or change another clinic's sessions.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { open, seal } from '../../lib/crypto.js';
import { parse, z } from '../../lib/validate.js';
import { addDays, localDate, type IsoDate } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import { stageByKey, type Graph, type Stage } from '../bpms/graph.js';
import { afterSessionMoved, defaultOutcome } from '../treatments/sessionEnd.js';
import { completeStage, versionGraph } from '../bpms/engine.js';
import type { AuthUser } from '../identity/users.js';
import { alertsFor, type MedicalAlert } from '../medical/medical.js';
import { lockAppointment, setStatus } from '../scheduling/transitions.js';
import { closeUnsignedTasks } from '../visits/unsigned.js';
import { STARTING_CATALOGUE, cleanDetails, type ActionDef } from './catalogue.js';
import { catalogueVersions, currentCatalogue } from './catalogueStore.js';
import { actionOffer, activeTreatmentActions, offeredActions } from '../services/ownActions.js';
import { reconcileSession } from '../inventory/usage.js';
import { draftSessionCharges } from '../payments/extraCharges.js';
import { orderLabWorkAfterSession } from '../labwork/sessionOrders.js';
import { notify } from '../notifications/notify.js';
import { applyCare, type SignedAction } from './patientCare.js';
import { saveAdviceWhileSigning, sendVisitAdvice } from './visitAdvice.js';
import { actionSentence } from './sentence.js';
import { isTemplateCode } from './templateShape.js';
import { templateActions, templateDefsOf, treatmentTemplates } from './treatmentTemplates.js';

/** `amending` is a signed session reopened by an amendment (decisions/0061): editable like a draft. */
export const SESSION_STATUSES = { draft: 'پیش‌نویس', signed: 'امضاشده', amending: 'در حال اصلاح' } as const;
export type SessionStatus = keyof typeof SESSION_STATUSES;

/** A session as its page shows it. */
export interface SessionView {
    id: number;
    status: SessionStatus;
    status_label: string;
    version: number;
    /** `type`: the visit's appointment type code, whose forms the session offers first (decisions/0287). */
    visit: { id: number; status: string; day: string; unit: string | null; type: string | null };
    patient: { id: number; name: string; alerts: MedicalAlert[] };
    treatment: { id: number; service: string } | null;
    stage: { id: number; label: string } | null;
    /**
     * What the signature will record for the stage (decisions/0061): the outcomes to choose from while the
     * session's stage is still open and the session was never signed; empty when signing moves nothing.
     */
    outcomes: Array<{ key: string; label: string }>;
    /** The outcome chosen when the signer picks none: a one-visit treatment's «جلسهٔ دیگر» (decisions/0313). */
    default_outcome: string | null;
    signed: { by: string | null; at: string; outcome: string | null } | null;
    /** Amendments, newest first, each with the signed text it replaced. */
    amendments: Array<{ id: number; reason: string; by: string | null; at: string; previous: string[] }>;
    clinician: string | null;
    /** The session's doctor, whose preferences fill new actions (decisions/0059). */
    clinician_id: number | null;
    /** `text` is the action in words (decisions/0058). */
    actions: Array<{ id: number; code: string; label: string; text: string; author: string | null; created_at: string }>;
    /** «ثبت با تأخیر»: the actions were first written after the visit's day (decisions/0085). */
    late: boolean;
}

/** An active treatment the session picker offers for a visit. */
export interface TreatmentChoice {
    id: number;
    service: string;
}

/**
 * Open the session of a visit for one treatment, making it the first time. Inputs: the visit id and
 * the treatment id (null for a general session, allowed only when the patient has no active
 * treatment, so a treatment's work is never filed outside it). Result: the session id. Throws
 * HttpError 404 (not this clinic's visit), ValidationError 'visit' (closed), 'treatment_id' (not this
 * patient's active treatment, or needed). No audit: opening is not reading.
 */
export async function openSession(user: AuthUser, visitId: number, treatmentId: number | null): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    return transaction(async (tx) => {
        const v = await tx.selectFrom('visits').select(['id', 'status', 'patient_id', 'clinician_id']).where('id', '=', visitId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!v) throw new HttpError(404);
        if (v.status !== 'open') throw ValidationError.of('visit', 'این ویزیت بسته شده است؛ جلسهٔ تازه برایش باز نمی‌شود.');
        const active = await activeTreatments(tx, clinicId, v.patient_id);
        if (treatmentId === null && active.length) throw ValidationError.of('treatment_id', 'درمان این جلسه را انتخاب کنید.');
        if (treatmentId !== null && !active.some((t) => t.id === treatmentId)) throw ValidationError.of('treatment_id', 'این درمان برای این بیمار جاری نیست.');
        const found = await sessionOf(tx, v.id, treatmentId);
        if (found) return found;
        await tx
            .insertInto('clinical_sessions')
            .values({ clinic_id: clinicId, visit_id: v.id, patient_id: v.patient_id, treatment_id: treatmentId, stage_instance_id: treatmentId ? await activeStage(tx, treatmentId) : null, clinician_id: v.clinician_id ?? (treatmentId ? await treatmentClinician(tx, treatmentId) : null), created_by: user.id })
            .ignore()
            .execute();
        // The unique key settles two desks opening at once: both read back the one row.
        return (await sessionOf(tx, v.id, treatmentId))!;
    });
}

/** How long after a visit its actions may still be written late (the completion engine's window, decisions/0083). */
export const LATE_WINDOW_DAYS = 90;

/**
 * Open the session of a visit the patient has already left, to write what was done late («ثبت با
 * تأخیر», phase 5.2, decisions/0083). As openSession, but for a done visit of the last
 * LATE_WINDOW_DAYS. The session joins the treatment's open stage only when no later visit of the
 * treatment has a session: signing it must never complete a stage a later visit is working in.
 * Throws HttpError 404; ValidationError 'visit' (not done, or too old), 'treatment_id'.
 */
export async function openLateSession(user: AuthUser, visitId: number, treatmentId: number | null): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    return transaction(async (tx) => {
        const v = await tx.selectFrom('visits').select(['id', 'status', 'day', 'patient_id', 'clinician_id']).where('id', '=', visitId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!v) throw new HttpError(404);
        if (v.status !== 'done') throw ValidationError.of('visit', 'این ویزیت انجام‌شده نیست.');
        if (v.day < addDays(localDate(), -LATE_WINDOW_DAYS)) throw ValidationError.of('visit', 'این ویزیت قدیمی‌تر از آن است که کار درمانی‌اش دیرتر ثبت شود.');
        const active = await activeTreatments(tx, clinicId, v.patient_id);
        if (treatmentId === null && active.length) throw ValidationError.of('treatment_id', 'درمان این جلسه را انتخاب کنید.');
        if (treatmentId !== null && !active.some((t) => t.id === treatmentId)) throw ValidationError.of('treatment_id', 'این درمان برای این بیمار جاری نیست.');
        const found = await sessionOf(tx, v.id, treatmentId);
        if (found) return found;
        const later = treatmentId
            ? await tx.selectFrom('clinical_sessions as s').innerJoin('visits as x', 'x.id', 's.visit_id').select('s.id').where('s.treatment_id', '=', treatmentId).where('x.day', '>', v.day).executeTakeFirst()
            : undefined;
        await tx
            .insertInto('clinical_sessions')
            .values({ clinic_id: clinicId, visit_id: v.id, patient_id: v.patient_id, treatment_id: treatmentId, stage_instance_id: treatmentId && !later ? await activeStage(tx, treatmentId) : null, clinician_id: v.clinician_id ?? (treatmentId ? await treatmentClinician(tx, treatmentId) : null), created_by: user.id })
            .ignore()
            .execute();
        return (await sessionOf(tx, v.id, treatmentId))!;
    });
}

/** The patient's active treatments, for choosing which one a visit's session is for. No side effects. */
export async function activeTreatments(conn: Conn, clinicId: number, patientId: number): Promise<TreatmentChoice[]> {
    return conn
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['t.id', 's.name as service'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.patient_id', '=', patientId)
        .where('t.status', '=', 'active')
        .orderBy('t.id')
        .execute();
}

/**
 * `activeTreatments` for many patients in one query, by patient id (a patient with none maps to an empty list), so a
 * day board reads its open visits' choices at once instead of one query per visit (debt review 2026-11-15).
 * No side effects.
 */
export async function activeTreatmentsOf(clinicId: number, patientIds: number[]): Promise<Map<number, TreatmentChoice[]>> {
    const out = new Map<number, TreatmentChoice[]>(patientIds.map((id) => [id, []]));
    if (!patientIds.length) return out;
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['t.id', 't.patient_id', 's.name as service'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.patient_id', 'in', [...new Set(patientIds)])
        .where('t.status', '=', 'active')
        .orderBy('t.id')
        .execute();
    for (const r of rows) out.get(r.patient_id)!.push({ id: r.id, service: r.service });
    return out;
}

const actionSchema = z.object({
    code: z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/, 'کار درمانی را انتخاب کنید.'),
    details: z.record(z.unknown()).default({}),
    /**
     * At a general visit (decisions/0296): the patient's other active treatment the action is taken from (its
     * version reads it), or null for the clinic's general actions; absent for the session's own offer.
     */
    from_treatment: z.coerce.number().int().positive().nullable().optional(),
});

/**
 * Add an action to a draft session. Inputs: the code of an action the session offers (its treatment's own,
 * decisions/0288, else the clinic's published catalogue, decisions/0058) and its details by field key. Result: the action id. Throws HttpError 404,
 * ValidationError 'session' (signed), 'code' (not an action on offer), `details.<field>` errors.
 * Side effects: bumps the session's version.
 */
export async function addAction(user: AuthUser, sessionId: number, input: unknown): Promise<number> {
    const a = parse(actionSchema, input);
    return transaction(async (tx) => (await insertActions(tx, user, sessionId, [a], () => ''))[0]);
}

/**
 * Add several actions at once, all or none (phase 2.4, decisions/0060): a session template or «مثل
 * دفعهٔ قبل» lands as one change. Inputs: `actions`, each a code and its details. Result: the ids in
 * order. Throws as addAction, with errors keyed `actions.<n>.code` and `actions.<n>.details.<field>`.
 * Side effects: bumps the session's version once.
 */
export async function addActions(user: AuthUser, sessionId: number, input: unknown): Promise<number[]> {
    const { actions } = parse(z.object({ actions: z.array(actionSchema).min(1, 'کار درمانی‌ای برای ثبت نیست.').max(20) }), input);
    return transaction(async (tx) => insertActions(tx, user, sessionId, actions, (n) => `actions.${n}.`));
}

async function insertActions(tx: Tx, user: AuthUser, sessionId: number, actions: Array<z.infer<typeof actionSchema>>, prefix: (n: number) => string): Promise<number[]> {
    const s = await lockDraft(tx, user.clinic!.clinicId, sessionId);
    const own = await treatmentTemplates(tx, s.clinic_id, s.treatment_id);
    const offer = await actionOffer(tx, s.clinic_id, own.actions, null);
    // The treatment's template forms are actions of this session too (decisions/0227).
    const offered = [...offeredActions(offer), ...templateActions(own.templates)];
    const errors: Record<string, string> = {};
    const elsewhere = await otherSources(tx, s, actions);
    const rows = actions.map((a, n) => {
        const source = a.from_treatment === undefined ? null : elsewhere.get(a.from_treatment);
        const def = (source ? source.actions : offered).find((x) => x.code === a.code);
        if (!def) {
            errors[`${prefix(n)}code`] = 'این کار درمانی در فهرست کارهای درمانی مطب نیست.';
            return null;
        }
        const r = cleanDetails(def, a.details);
        for (const [k, m] of Object.entries(r.errors)) errors[`${prefix(n)}${k}`] = m;
        return { code: a.code, data: r.data, versionId: source ? source.versionId : undefined };
    });
    if (Object.keys(errors).length) throw new ValidationError(errors);
    const last = await tx.selectFrom('clinical_actions').select((eb) => eb.fn.max('sort').as('sort')).where('session_id', '=', s.id).executeTakeFirst();
    let sort = Number(last?.sort ?? 0);
    const ids: number[] = [];
    for (const r of rows) {
        const res = await tx
            .insertInto('clinical_actions')
            // A treatment's own action reads with the treatment version it was written with (decisions/0288).
            .values({ clinic_id: s.clinic_id, session_id: s.id, code: r!.code, catalogue_id: offer.catalogueId, service_version_id: r!.versionId !== undefined ? r!.versionId : isTemplateCode(r!.code) || offer.fromTreatment ? own.versionId : null, details: seal(JSON.stringify(r!.data)), sort: ++sort, created_by: user.id, updated_by: user.id })
            .executeTakeFirstOrThrow();
        ids.push(Number(res.insertId));
    }
    await bump(tx, s.id);
    return ids;
}

/**
 * Where actions taken at a general visit come from (decisions/0296): by `from_treatment`, the patient's other active
 * treatment's current version and actions, and for null the clinic's catalogue (recorded with no treatment version).
 * A treatment that is not the patient's active one offers nothing, so its actions are refused. No side effects.
 */
async function otherSources(tx: Tx, s: { clinic_id: number; patient_id: number }, actions: Array<z.infer<typeof actionSchema>>): Promise<Map<number | null, { versionId: number | null; actions: ActionDef[] }>> {
    const out = new Map<number | null, { versionId: number | null; actions: ActionDef[] }>();
    for (const from of new Set(actions.map((a) => a.from_treatment).filter((x) => x !== undefined))) {
        if (from === null) out.set(null, { versionId: null, actions: (await currentCatalogue(tx, s.clinic_id)).definition.actions.filter((a) => a.enabled) });
        else out.set(from!, (await activeTreatmentActions(tx, s.clinic_id, s.patient_id, from!)) ?? { versionId: null, actions: [] });
    }
    return out;
}

/**
 * The actions of the patient's previous session for the same treatment, for «مثل دفعهٔ قبل»
 * (decisions/0060): the latest earlier session that has actions, read through today's catalogue so an
 * action or option since switched off is left out. Result: its day and actions, or null. No side effects.
 */
export async function previousSession(clinicId: number, sessionId: number): Promise<{ day: string; actions: Array<{ code: string; details: Record<string, unknown> }> } | null> {
    const s = await db().selectFrom('clinical_sessions').select(['id', 'patient_id', 'treatment_key', 'created_at']).where('id', '=', sessionId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) return null;
    const prev = await db()
        .selectFrom('clinical_sessions as s')
        .innerJoin('visits as v', 'v.id', 's.visit_id')
        .select(['s.id', 'v.day'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.patient_id', '=', s.patient_id)
        .where('s.treatment_key', '=', s.treatment_key)
        .where('s.id', '<', s.id)
        .where((eb) => eb.exists(eb.selectFrom('clinical_actions as a').select('a.id').whereRef('a.session_id', '=', 's.id').where('a.removed_at', 'is', null)))
        .orderBy('s.id', 'desc')
        .executeTakeFirst();
    if (!prev) return null;
    const [own, rows] = await Promise.all([
        treatmentTemplates(db(), clinicId, s.treatment_key || null),
        db().selectFrom('clinical_actions').select(['code', 'details']).where('session_id', '=', prev.id).where('removed_at', 'is', null).orderBy('sort').execute(),
    ]);
    // Today's actions and templates: one since removed is left out like a switched-off action.
    const offered = [...offeredActions(await actionOffer(db(), clinicId, own.actions, null)), ...templateActions(own.templates)];
    const actions = rows.flatMap((r) => {
        const def = offered.find((x) => x.code === r.code);
        return def ? [{ code: r.code, details: cleanDetails(def, readDetails(r.details), { partial: true }).data as Record<string, unknown> }] : [];
    });
    return actions.length ? { day: prev.day, actions } : null;
}

const signSchema = z.object({
    version: z.coerce.number().int().positive(),
    outcome: z.string().trim().max(60).nullable().optional(),
    reason: z.string().trim().max(300).nullable().optional(),
    /**
     * The advice list as the signer sees it, when it has unsaved edits (decisions/0295): saved before sending, so
     * the patient gets exactly that text. Absent: the saved list (or the visit's defaults) is sent.
     */
    advice: z.array(z.unknown()).nullish(),
});

/**
 * The doctor signs the session (phase 2.5, decisions/0061). The first signature also records the
 * outcome of the stage the session was opened in, when that stage is still open: the stage completes
 * (its prerequisites and the process's role rule as at «انجام شد»), the next one opens, and a visit the
 * patient already left (decisions/0056) has its appointment marked done. Signing an amendment moves
 * nothing again. Inputs: the `version` the signer saw, the outcome (picked by itself when the stage has
 * one) and a reason (a prerequisite override). Throws HttpError 404, 403 (the stage's role is not the
 * signer's); ValidationError 'session' (signed already, or no action), 'version' (changed since the
 * screen was read), 'outcome', 'reason' (completeStage's). Side effects: the stage moves, the doctor's
 * «ثبت نتیجهٔ ویزیت» task closes, the patient's instructions change and, after the commit, the patient
 * app hears (patientCare.ts), the visit's advice is sent to the app and/or by SMS (visitAdvice.ts), the stock
 * the session used is taken (inventory/usage.ts), extras beyond the treatment's price become draft charges
 * (payments/extraCharges.ts), the lab work the visit orders becomes a job ready to send (labwork/sessionOrders.ts), audit
 * `clinical_session.signed`, the «امضای جلسهٔ بالینی» notification.
 */
export async function signSession(user: AuthUser, sessionId: number, input: unknown): Promise<void> {
    const i = parse(signSchema, input);
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const s = await lockSession(tx, clinicId, sessionId);
        if (s.status === 'signed') throw ValidationError.of('session', 'این جلسه قبلاً امضا شده است.');
        // A screen read before someone else's change would sign what the signer never saw (brief §14 scenario 1).
        if (s.version !== i.version) throw ValidationError.of('version', 'جلسه در این فاصله تغییر کرده است؛ صفحه را دوباره ببینید و بعد امضا کنید.');
        const count = await tx.selectFrom('clinical_actions').select((eb) => eb.fn.countAll<number>().as('n')).where('session_id', '=', s.id).where('removed_at', 'is', null).executeTakeFirstOrThrow();
        if (!Number(count.n)) throw ValidationError.of('session', 'جلسهٔ بدون کار درمانی امضا نمی‌شود.');
        const amending = s.status === 'amending';
        // Unsaved advice edits travel with the signature and are saved first (decisions/0295).
        if (i.advice && !amending) await saveAdviceWhileSigning(tx, user, s.id, i.advice);
        const outcome = amending ? s.outcome : await moveStage(tx, user, s, i);
        const now = new Date();
        await tx.updateTable('clinical_sessions').set({ status: 'signed', outcome, signed_by: user.id, signed_at: now }).where('id', '=', s.id).execute();
        await bump(tx, s.id);
        if (amending) await tx.updateTable('clinical_session_amendments').set({ signed_by: user.id, signed_at: now }).where('session_id', '=', s.id).where('signed_at', 'is', null).execute();
        // What the doctor signed becomes the patient's instructions and app reminders (decisions/0063).
        const visit = await tx.selectFrom('visits').select('day').where('id', '=', s.visit_id).executeTakeFirstOrThrow();
        await applyCare(tx, user, s.patient_id, await signedActions(tx, clinicId, s.id), visit.day);
        // The visit's advice goes to the app list and/or by SMS, once (decisions/0289).
        await sendVisitAdvice(tx, user, s);
        // What the session used leaves stock now, and an amendment's signature corrects it (decisions/0096).
        await reconcileSession(tx, user, s.id);
        // Extras beyond what the treatment's price covers wait for the desk as draft charges (decisions/0185).
        await draftSessionCharges(tx, clinicId, s.id);
        // A visit that orders the treatment's lab work makes its job, once per session (decisions/0290).
        await orderLabWorkAfterSession(tx, user, s.id);
        await audit('clinical_session.signed', { type: 'clinical_session', id: s.id }, { outcome, amendment: amending }, tx);
        // «امضای جلسهٔ بالینی» for the desk (decisions/0104); an amendment's signature is not a new visit.
        if (!amending) {
            const who = await tx.selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', s.patient_id).executeTakeFirstOrThrow();
            await notify({ clinicId, event: 'session.signed', words: { name: `${who.first_name} ${who.last_name}`.trim(), doctor: user.name }, url: `/patients/${s.patient_id}`, key: `session:${s.id}` }, tx);
        }
    });
}

/**
 * Complete the session's stage with the signer's outcome, when it is still open. Locks in booking's
 * order (day, appointment, stage) so it never deadlocks with «انجام شد». Result: the outcome recorded,
 * or null when the stage had already moved on (or the session has none).
 */
async function moveStage(tx: Tx, user: AuthUser, s: { visit_id: number; stage_instance_id: number | null }, i: z.infer<typeof signSchema>): Promise<string | null> {
    if (!s.stage_instance_id) return null;
    const stage = await sessionStage(s.stage_instance_id);
    if (!stage?.active) return null;
    // A one-visit treatment goes round again unless the signer chose «پایان درمان» (decisions/0313).
    const outcome = i.outcome || defaultOutcome(stage.graph, stage.stage);
    if (!outcome) throw ValidationError.of('outcome', 'نتیجهٔ این مرحله را برای امضا انتخاب کنید.');
    const visit = await tx.selectFrom('visits').select(['status', 'appointment_id']).where('id', '=', s.visit_id).executeTakeFirstOrThrow();
    const appointment = visit.appointment_id ? await lockAppointment(tx, user.clinic!.clinicId, visit.appointment_id) : null;
    await completeStage(user, s.stage_instance_id, outcome, { reason: i.reason, conn: tx });
    await closeUnsignedTasks(tx, s.stage_instance_id, user.id);
    await afterSessionMoved(tx, s.stage_instance_id, outcome);
    // The patient left before the signature (decisions/0056): the appointment waited «حاضر در مطب» for it.
    if (appointment?.status === 'checked_in' && appointment.stage_instance_id === s.stage_instance_id && visit.status !== 'open') await setStatus(tx, appointment, 'completed', null, user.id);
    return outcome;
}

/**
 * Reopen a signed session to correct it (decisions/0061). The signed text is kept with the reason, so
 * the record shows what was signed and why it changed; signing again does not move the stage again.
 * Inputs: `reason` (required). Throws HttpError 404, ValidationError 'session' (not signed), 'reason'.
 * Side effects: audit `clinical_session.amended` (without the reason, which may be clinical).
 */
export async function amendSession(user: AuthUser, sessionId: number, input: unknown): Promise<void> {
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'دلیل اصلاحیه را بنویسید.').max(300) }), input);
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const s = await lockSession(tx, clinicId, sessionId);
        if (s.status !== 'signed') throw ValidationError.of('session', 'فقط جلسهٔ امضاشده اصلاحیه می‌گیرد.');
        const previous = (await sessionActions(clinicId, s.id, tx)).map((a) => a.text);
        const m = await tx
            .insertInto('clinical_session_amendments')
            .values({ clinic_id: clinicId, session_id: s.id, reason, previous: seal(JSON.stringify(previous))!, previous_signed_by: s.signed_by, previous_signed_at: s.signed_at, created_by: user.id })
            .executeTakeFirstOrThrow();
        await tx.updateTable('clinical_sessions').set({ status: 'amending' }).where('id', '=', s.id).execute();
        await bump(tx, s.id);
        await audit('clinical_session.amended', { type: 'clinical_session', id: s.id }, { amendment: Number(m.insertId) }, tx);
    });
}

/**
 * Whether a stage waits for a session's signature (decisions/0061): «انجام شد» and «خروج بیمار» then
 * leave the outcome to the signature, so the stage is never moved twice or around the doctor. No side effects.
 */
export async function stageAwaitsSignature(conn: Conn, stageInstanceId: number): Promise<boolean> {
    // An empty session (opened and left) holds nothing to sign, so it does not hold the stage either.
    const row = await conn
        .selectFrom('clinical_sessions as s')
        .select('s.id')
        .where('s.stage_instance_id', '=', stageInstanceId)
        .where('s.status', '=', 'draft')
        .where((eb) => eb.exists(eb.selectFrom('clinical_actions as a').select('a.id').whereRef('a.session_id', '=', 's.id').where('a.removed_at', 'is', null)))
        .executeTakeFirst();
    return !!row;
}

/** Hide an action of a draft session (kept for the record). Throws HttpError 404, ValidationError 'session'. */
export async function removeAction(user: AuthUser, actionId: number): Promise<void> {
    await transaction(async (tx) => {
        const a = await tx.selectFrom('clinical_actions').select(['id', 'session_id']).where('id', '=', actionId).where('clinic_id', '=', user.clinic!.clinicId).where('removed_at', 'is', null).executeTakeFirst();
        if (!a) throw new HttpError(404);
        await lockDraft(tx, user.clinic!.clinicId, a.session_id);
        // Re-checked under the session's lock: of two people removing the same action, the second is told
        // it is gone rather than overwriting who removed it (brief §14 scenario 5).
        const r = await tx.updateTable('clinical_actions').set({ removed_at: new Date(), removed_by: user.id }).where('id', '=', a.id).where('removed_at', 'is', null).executeTakeFirst();
        if (!Number(r.numUpdatedRows)) throw new HttpError(404);
        await bump(tx, a.session_id);
    });
}

/**
 * «ثبت با تأخیر» (decisions/0085): a session whose first action was written on a later day than its
 * visit. The record keeps the visit's day; the badge tells a reader the note was not made at the chair.
 */
export function writtenLate(visitDay: IsoDate, actions: Array<{ created_at: string | Date }>): boolean {
    if (!actions.length) return false;
    const first = Math.min(...actions.map((a) => new Date(a.created_at).getTime()));
    return localDate(new Date(first)) > visitDay;
}

/**
 * A session with its header and actions. Throws HttpError 404 (not this clinic's). Side effects:
 * audit `patient.viewed` (the page shows the patient's medical alerts).
 */
export async function sessionView(user: AuthUser, sessionId: number): Promise<SessionView> {
    const clinicId = user.clinic!.clinicId;
    const s = await db()
        .selectFrom('clinical_sessions as s')
        .innerJoin('visits as v', 'v.id', 's.visit_id')
        .innerJoin('patients as p', 'p.id', 's.patient_id')
        .leftJoin('patient_treatments as t', 't.id', 's.treatment_id')
        .leftJoin('services as sv', 'sv.id', 't.service_id')
        .leftJoin('staff as st', 'st.id', 's.clinician_id')
        .leftJoin('users as u', 'u.id', 'st.user_id')
        .leftJoin('unit_assignments as ua', (j) => j.onRef('ua.visit_id', '=', 'v.id').on('ua.released_at', 'is', null))
        .leftJoin('resources as r', 'r.id', 'ua.resource_id')
        .leftJoin('users as su', 'su.id', 's.signed_by')
        .leftJoin('appointments as ap', 'ap.id', 'v.appointment_id')
        .leftJoin('appointment_types as at', 'at.id', 'ap.appointment_type_id')
        .select(['at.code as visit_type', 's.id', 's.status', 's.version', 's.outcome', 's.signed_at', 'su.name as signer', 's.clinician_id', 's.treatment_id', 's.stage_instance_id', 'v.id as visit_id', 'v.status as visit_status', 'v.day', 'r.name as unit', 'p.id as patient_id', 'p.first_name', 'p.last_name', 'sv.name as service', 'u.name as clinician'])
        .where('s.id', '=', sessionId)
        .where('s.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!s) throw new HttpError(404);
    await audit('patient.viewed', { type: 'patient', id: s.patient_id }, { for: 'clinical_session', session: s.id });
    const [alerts, actions, stage, amendments] = await Promise.all([alertsFor(clinicId, [s.patient_id]), sessionActions(clinicId, s.id), sessionStage(s.stage_instance_id), amendmentsOf(s.id)]);
    const signs = s.status === 'draft' && stage?.active;
    return {
        id: s.id,
        status: s.status as SessionStatus,
        status_label: SESSION_STATUSES[s.status as SessionStatus] ?? s.status,
        version: s.version,
        visit: { id: s.visit_id, status: s.visit_status, day: s.day, unit: s.unit, type: s.visit_type ?? null },
        patient: { id: s.patient_id, name: `${s.first_name} ${s.last_name}`.trim(), alerts: alerts.get(s.patient_id) ?? [] },
        treatment: s.treatment_id ? { id: s.treatment_id, service: s.service ?? '' } : null,
        stage: stage && { id: stage.id, label: stage.label },
        outcomes: signs ? (stage!.stage?.outcomes ?? []).map((o) => ({ key: o.key, label: o.label })) : [],
        default_outcome: signs ? defaultOutcome(stage!.graph, stage!.stage) : null,
        signed: s.signed_at ? { by: s.signer, at: s.signed_at.toISOString(), outcome: outcomeLabel(stage?.stage, s.outcome) } : null,
        amendments,
        clinician: s.clinician,
        clinician_id: s.clinician_id,
        actions,
        late: writtenLate(s.day, actions),
    };
}

/** The sessions of a visit, so «امروز» can show which treatments already have one. No side effects. */
export async function visitSessions(clinicId: number, visitIds: number[]): Promise<Map<number, Array<{ id: number; treatment_id: number | null; status: string }>>> {
    const out = new Map<number, Array<{ id: number; treatment_id: number | null; status: string }>>();
    if (!visitIds.length) return out;
    const rows = await db().selectFrom('clinical_sessions').select(['id', 'visit_id', 'treatment_id', 'status']).where('clinic_id', '=', clinicId).where('visit_id', 'in', visitIds).execute();
    for (const r of rows) out.set(r.visit_id, [...(out.get(r.visit_id) ?? []), { id: r.id, treatment_id: r.treatment_id, status: r.status }]);
    return out;
}

/** A session's actions in order, each as a sentence in the catalogue version it was written with. No side effects. */
export async function sessionActions(clinicId: number, sessionId: number, conn: Conn = db()) {
    const rows = await conn
        .selectFrom('clinical_actions as a')
        .leftJoin('users as u', 'u.id', 'a.created_by')
        .select(['a.id', 'a.code', 'a.catalogue_id', 'a.service_version_id', 'a.details', 'a.created_at', 'u.name as author'])
        .where('a.session_id', '=', sessionId)
        .where('a.removed_at', 'is', null)
        .orderBy('a.sort')
        .execute();
    const defOf = await writtenDefs(conn, clinicId, rows);
    return rows.map((r) => {
        const def = defOf(r);
        return { id: r.id, code: r.code, label: def?.label ?? r.code, text: actionSentence(def, r.code, readDetails(r.details)), author: r.author, created_at: r.created_at.toISOString() };
    });
}

/** The session's actions with the catalogue version each was written with, for what the signature tells the patient. */
async function signedActions(tx: Tx, clinicId: number, sessionId: number): Promise<SignedAction[]> {
    const rows = await tx.selectFrom('clinical_actions').select(['code', 'catalogue_id', 'service_version_id', 'details']).where('session_id', '=', sessionId).where('removed_at', 'is', null).orderBy('sort').execute();
    const defOf = await writtenDefs(tx, clinicId, rows);
    return rows.map((r) => ({ code: r.code, def: defOf(r), details: readDetails(r.details) }));
}

/** A recorded action's code and the versions it was written with. */
interface WrittenAction { code: string; catalogue_id: number | null; service_version_id: number | null }

/**
 * How recorded actions read: one written with a treatment version (a template form, decisions/0227, or the
 * treatment's own action, decisions/0288) with that version, else with the catalogue version it was written
 * with (phase 2.1's notes have none: the starting catalogue). No side effects.
 */
async function writtenDefs(conn: Conn, clinicId: number, rows: WrittenAction[]): Promise<(r: WrittenAction) => ActionDef | undefined> {
    const [catalogues, versions] = await Promise.all([
        catalogueVersions(clinicId, rows.flatMap((r) => (r.catalogue_id ? [r.catalogue_id] : []))),
        templateDefsOf(conn, clinicId, rows.flatMap((r) => (r.service_version_id ? [r.service_version_id] : []))),
    ]);
    const fromCatalogue = (r: WrittenAction) => (isTemplateCode(r.code) ? undefined : (r.catalogue_id ? catalogues.get(r.catalogue_id) : STARTING_CATALOGUE)?.actions.find((x) => x.code === r.code));
    return (r) => (r.service_version_id ? versions.get(r.service_version_id)?.find((x) => x.code === r.code) : undefined) ?? fromCatalogue(r);
}

/** An action's sealed details, opened; empty when unreadable. No side effects. */
export function readDetails(sealed: string | null): Record<string, unknown> {
    try {
        return JSON.parse(open(sealed) ?? '{}') as Record<string, unknown>;
    } catch {
        return {};
    }
}

/** The stage the session was opened in: its label, its definition and whether it is still open. */
async function sessionStage(stageInstanceId: number | null): Promise<{ id: number; label: string; active: boolean; stage: Stage | undefined; graph: Graph } | null> {
    if (!stageInstanceId) return null;
    const si = await db()
        .selectFrom('stage_instances as s')
        .innerJoin('process_instances as i', 'i.id', 's.instance_id')
        .select(['s.id', 's.stage_key', 's.status', 'i.status as instance_status', 'i.process_version_id'])
        .where('s.id', '=', stageInstanceId)
        .executeTakeFirst();
    if (!si) return null;
    const graph = await versionGraph(si.process_version_id);
    const stage = stageByKey(graph, si.stage_key);
    return { id: si.id, label: stage?.label ?? si.stage_key, active: si.status === 'active' && si.instance_status === 'active', stage, graph };
}

function outcomeLabel(stage: Stage | undefined, key: string | null): string | null {
    return key ? (stage?.outcomes.find((o) => o.key === key)?.label ?? key) : null;
}

async function amendmentsOf(sessionId: number): Promise<SessionView['amendments']> {
    const rows = await db()
        .selectFrom('clinical_session_amendments as m')
        .leftJoin('users as u', 'u.id', 'm.created_by')
        .select(['m.id', 'm.reason', 'm.previous', 'm.created_at', 'u.name as by'])
        .where('m.session_id', '=', sessionId)
        .orderBy('m.id', 'desc')
        .execute();
    return rows.map((r) => ({ id: r.id, reason: r.reason, by: r.by, at: r.created_at.toISOString(), previous: readPrevious(r.previous) }));
}

function readPrevious(sealed: string): string[] {
    try {
        return JSON.parse(open(sealed) ?? '[]') as string[];
    } catch {
        return [];
    }
}

/** A walk-in has no doctor named; the treatment's doctor is then the session's, so their preferences apply. */
async function treatmentClinician(tx: Tx, treatmentId: number): Promise<number | null> {
    const t = await tx.selectFrom('patient_treatments').select('clinician_id').where('id', '=', treatmentId).executeTakeFirst();
    return t?.clinician_id ?? null;
}

async function activeStage(tx: Tx, treatmentId: number): Promise<number | null> {
    const s = await tx
        .selectFrom('stage_instances as s')
        .innerJoin('process_instances as i', 'i.id', 's.instance_id')
        .select('s.id')
        .where('i.treatment_id', '=', treatmentId)
        .where('s.status', '=', 'active')
        .orderBy('s.id')
        .executeTakeFirst();
    return s?.id ?? null;
}

async function sessionOf(tx: Tx, visitId: number, treatmentId: number | null): Promise<number | undefined> {
    const s = await tx.selectFrom('clinical_sessions').select('id').where('visit_id', '=', visitId).where('treatment_key', '=', treatmentId ?? 0).executeTakeFirst();
    return s?.id;
}

async function lockSession(tx: Tx, clinicId: number, sessionId: number) {
    const s = await tx.selectFrom('clinical_sessions').selectAll().where('id', '=', sessionId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
    if (!s) throw new HttpError(404);
    return s;
}

/** A session that may still be written into: a draft, or a signed one reopened by an amendment. */
async function lockDraft(tx: Tx, clinicId: number, sessionId: number) {
    const s = await lockSession(tx, clinicId, sessionId);
    if (s.status === 'signed') throw ValidationError.of('session', 'این جلسه امضا شده است؛ تغییر فقط با اصلاحیه.');
    return s;
}

async function bump(tx: Tx, sessionId: number): Promise<void> {
    await tx.updateTable('clinical_sessions').set((eb) => ({ version: eb('version', '+', 1) })).where('id', '=', sessionId).execute();
}
