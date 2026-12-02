/**
 * Calls placed from the app (decisions/0139): «تماس» on a lead, a patient or a guardian rings the staff
 * member's own extension through «تلفنچی», then dials the number; afterwards one tap records how it went. Where
 * the clinic has no Telefonchy line, the phone in hand dials and the same «نتیجه چه شد؟» sheet records the call
 * afterwards (`recordManualCall`, decisions/0300), so every call leaves its trace in the record and closes the
 * person's call tasks (callOutcome.ts).
 *
 * Rules: only a number of this clinic's patient, guardian or lead, or one an open «تماس برگشتی» task names, is
 * called or recorded; dialling through Telefonchy needs an extension; the call row keeps the number, who placed
 * it and for whom, never the token.
 * Never: dial a number nobody in the clinic is linked to, or touch another clinic's rows.
 */
import { db } from '../../db/index.js';
import { seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { callerNumber } from '../devices/calls.js';
import type { AuthUser } from '../identity/users.js';
import { isIsoDate, localDate } from '../../lib/time.js';
import { CALL_LATER, CALL_RESULT_KEYS, UNREACHED_RESULTS, WANTS_TREATMENT, type CallResult } from '../../../../shared/callResults.js';
import { applyCallOutcome } from './callOutcome.js';
import { partyNumber } from './inbound.js';
import { telephonyOf } from './settings.js';
import { SMART_CALL_FINAL, smartCall, smartCallStatus, TelephonyError } from './telefonchy.js';


const placeSchema = z.object({
    number: z.string().max(40),
    patient_id: z.coerce.number().int().positive().nullish(),
    lead_id: z.coerce.number().int().positive().nullish(),
});

/** The number belongs to this patient (or one of their guardians) or this lead, of this clinic. */
async function numberIsTheirs(clinicId: number, number: string, patientId: number | null, leadId: number | null): Promise<boolean> {
    if (patientId) {
        const p = await db().selectFrom('patients').select('mobile').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!p) return false;
        if (p.mobile === number) return true;
        const g = await db().selectFrom('guardians').select('id').where('patient_id', '=', patientId).where('mobile', '=', number).executeTakeFirst();
        if (g) return true;
    }
    if (leadId) {
        const l = await db().selectFrom('leads').select('mobile').where('id', '=', leadId).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (l?.mobile === number) return true;
    }
    return false;
}

/**
 * Place a call: Telefonchy rings the person's extension, then the number. Result: the call's id.
 * Errors: 422 on `number` (not this patient's or lead's), `exten` (no extension or no connection),
 * `call` (Telefonchy refused). Side effects: a `phone_calls` row, audit `call.placed`.
 */
export async function placeCall(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(placeSchema, input);
    const number = callerNumber(v.number);
    if (!number || !(await numberIsTheirs(clinicId, number, v.patient_id ?? null, v.lead_id ?? null))) throw ValidationError.of('number', 'این شماره در پرونده یا متقاضی نیست.');
    const t = await telephonyOf(clinicId);
    const me = user.clinic!.staffId ? await db().selectFrom('staff').select('phone_exten').where('id', '=', user.clinic!.staffId).executeTakeFirst() : undefined;
    if (!t?.serviceId || !me?.phone_exten) throw ValidationError.of('exten', 'تلفن مطب وصل نیست یا داخلی شما در «تنظیمات ← تلفن» تعیین نشده است.');
    let ref: string;
    try {
        ref = await smartCall(t.token, { serviceId: t.serviceId, exten: me.phone_exten, to: number });
    } catch (e) {
        throw ValidationError.of('call', e instanceof TelephonyError ? e.message : 'تماس برقرار نشد.');
    }
    const r = await db()
        .insertInto('phone_calls')
        .values({ clinic_id: clinicId, direction: 'out', number, staff_id: user.clinic!.staffId, patient_id: v.patient_id ?? null, lead_id: v.lead_id ?? null, provider_ref: ref, status: 'queued', created_by: user.id })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('call.placed', { type: 'phone_call', id }, { patient: v.patient_id ?? null, lead: v.lead_id ?? null });
    return id;
}

async function ownCall(clinicId: number, id: number) {
    const c = await db().selectFrom('phone_calls').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!c) throw new HttpError(404);
    return c;
}

/**
 * Where a placed call stands, asked of Telefonchy until it is answered or failed (the page asks
 * every few seconds, for at most a minute). Errors: 404. Side effect: the row's status.
 */
export async function callState(user: AuthUser, id: number): Promise<{ status: string; result: string | null }> {
    const clinicId = user.clinic!.clinicId;
    const c = await ownCall(clinicId, id);
    if (c.direction !== 'out' || !c.provider_ref || (SMART_CALL_FINAL as readonly string[]).includes(c.status)) return { status: c.status, result: c.result };
    const t = await telephonyOf(clinicId);
    if (!t) return { status: c.status, result: c.result };
    const status = await smartCallStatus(t.token, c.provider_ref).catch(() => c.status);
    if (status !== c.status) await db().updateTable('phone_calls').set({ status }).where('id', '=', id).execute();
    return { status, result: c.result };
}

const resultFields = {
    result: z.enum(CALL_RESULT_KEYS as [CallResult, ...CallResult[]]),
    note: z.string().trim().max(1000).nullish().transform((v) => v || null),
    call_on: z.string().nullish().refine((v) => !v || isIsoDate(v), 'تاریخ معتبر نیست.').transform((v) => v || null),
};
const resultSchema = z.object(resultFields);

/** «بعداً زنگ بزنید» needs a day after today; any other result ignores the day. */
function callOnOf(v: { result: CallResult; call_on: string | null }): string | null {
    if (v.result !== CALL_LATER) return null;
    if (!v.call_on || v.call_on <= localDate()) throw ValidationError.of('call_on', 'روز تماس دوباره را بعد از امروز بگذارید.');
    return v.call_on;
}

/**
 * Record how a Telefonchy call went and apply it (callOutcome.ts): the lead's log, the person's call tasks, the
 * day to call again. Errors: 404, 422 on `result` or `call_on`. Side effects: the row, the lead's log, tasks,
 * audit `call.result`. Result: the lead the call belongs to, if any (a new one for «درمان می‌خواهد»).
 */
export async function recordCallResult(user: AuthUser, id: number, input: unknown): Promise<{ lead_id: number | null }> {
    const clinicId = user.clinic!.clinicId;
    const c = await ownCall(clinicId, id);
    const v = parse(resultSchema, input);
    const callOn = callOnOf(v);
    await db().updateTable('phone_calls').set({ result: v.result, note: seal(v.note), ended_at: c.ended_at ?? new Date() }).where('id', '=', id).execute();
    const out = await applyCallOutcome({ clinicId, userId: user.id, staffId: user.clinic!.staffId, number: c.number, patientId: c.patient_id, leadId: c.lead_id, result: v.result, note: v.note, callOn });
    await audit('call.result', { type: 'phone_call', id }, { result: v.result });
    return { lead_id: out.leadId };
}

const manualSchema = z.object({ ...placeSchema.shape, ...resultFields });

/** True when an open «تماس برگشتی» task of this clinic names the number: the desk may call it back. */
async function awaitedCallback(clinicId: number, number: string): Promise<boolean> {
    return !!(await db().selectFrom('tasks').select('id').where('clinic_id', '=', clinicId).where('open_ref', '=', `callback:${number}`).executeTakeFirst());
}

/**
 * A call made from the phone in hand (a `tel:` link), recorded afterwards from the «نتیجه چه شد؟» sheet: the same
 * row and the same effects as a Telefonchy call's result. «درمان می‌خواهد» only for a number no patient or lead
 * has. Errors: 422 on `number` (not this patient's or lead's, and no callback waits for it), `result`,
 * `call_on`. Side effects: a `phone_calls` row, as `recordCallResult`, audit `call.result`.
 */
export async function recordManualCall(user: AuthUser, input: unknown): Promise<{ id: number; lead_id: number | null }> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(manualSchema, input);
    // Written as the phone reports it (inbound.ts `partyNumber`), so a callback's number matches its task.
    const number = partyNumber(v.number);
    const patientId = v.patient_id ?? null;
    const leadId = v.lead_id ?? null;
    const theirs = !!number && (patientId || leadId ? await numberIsTheirs(clinicId, number, patientId, leadId) : await awaitedCallback(clinicId, number));
    if (!number || !theirs) throw ValidationError.of('number', 'این شماره در پرونده یا متقاضی نیست.');
    if (v.result === WANTS_TREATMENT && (patientId || leadId)) throw ValidationError.of('result', 'این شماره بیمار یا متقاضی ثبت‌شده است.');
    const callOn = callOnOf(v);
    const r = await db()
        .insertInto('phone_calls')
        .values({ clinic_id: clinicId, direction: 'out', number, staff_id: user.clinic!.staffId, patient_id: patientId, lead_id: leadId, status: UNREACHED_RESULTS.includes(v.result) ? 'no_answer' : 'answered', result: v.result, note: seal(v.note), ended_at: new Date(), created_by: user.id })
        .executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    const out = await applyCallOutcome({ clinicId, userId: user.id, staffId: user.clinic!.staffId, number, patientId, leadId, result: v.result, note: v.note, callOn });
    await audit('call.result', { type: 'phone_call', id }, { result: v.result, manual: true });
    return { id, lead_id: out.leadId };
}
