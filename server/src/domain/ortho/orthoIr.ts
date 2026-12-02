/**
 * Ortho.ir's first-visit bookings into the clinic (owner's scenario S8, decisions/0026).
 *
 * Ortho.ir is where patients find the doctor and book a first consultation. Its PMS API sends a
 * signed webhook on every change of a visit (`X-Ortho-Signature: sha256=HMAC(body, secret)`). The
 * doctor or clinic manager makes an API key with this clinic's webhook address in «ارتو» →
 * «اتصال نرم‌افزار» (decisions/0039), which keeps the secret Ortho.ir shows once; a key made
 * elsewhere has its secret pasted into «اتصال به ارتو». Each visit then:
 * - lands in «متقاضیان» as a lead from `ortho_ir` (lost when cancelled there);
 * - becomes a real clinic appointment (decisions/0309, owner's «بساز» 2026-11-10): booked as the clinic's
 *   consultation visit with the chosen clinician through the booking core (day lock, clash and hours
 *   checks), for the lead's record (a consultee made for it when it has none); moved and cancelled with
 *   it; the lead reaches «نوبت گرفت» from that booking, as every consultation visit does;
 * - its deposit paid on Ortho.ir is a credit (payment method `ortho_ir`) on that appointment.
 * A visit the clinic cannot take (a clash, no time, no clinician chosen) is a task for reception.
 *
 * Guarantees: only signed deliveries are taken (timing-safe check); a delivery is idempotent by the
 * visit's id (one appointment, one deposit credit); nothing is taken for a clinic without the `ortho_ir`
 * module (residents never have it); schedule blocks of visits taken before 0309 stay readable until the
 * visit's next delivery.
 * Never: book over another appointment or past a booking rule, match a record by mobile alone
 * (decisions/0264), keep the secret unsealed, or put names or phones in audit data.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { db, transaction, type Tx } from '../../db/index.js';
import { open, seal } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { moduleOn } from '../app/modules.js';
import { audit } from '../audit/audit.js';
import { localDate, localMinutes, hhmm, jalaliLabel } from '../../lib/time.js';
import { recordExternalLead, recordOfLead } from '../crm/leads.js';
import { CONSULT_CODE } from '../crm/consultation.js';
import { creditOutsideDeposit } from '../payments/payments.js';
import { cancelFromOutside, moveFromOutside, placeFromOutside } from '../scheduling/booking.js';
import { ensureDays } from '../scheduling/transitions.js';
import { UPCOMING, type Status } from '../scheduling/types.js';
import { closeTasks, createTask } from '../tasks/tasks.js';
import type { AuthUser } from '../identity/users.js';
import { isMirror } from '../edition/edition.js';
import { enqueueCommand } from '../sync/commands.js';
import { orthoIrLeadRef } from './orthoIrLeads.js';
import { DOCTOR_ROLES } from '../identity/roles.js';

/** Ortho.ir statuses after which the visit no longer stands there. */
const RELEASED = new Set(['cancelled', 'no_show', 'completed']);
/** Ortho.ir's first consultation, when it sends no duration. */
const DEFAULT_MINUTES = 30;

const hookPath = (token: string) => `/hooks/ortho-ir/${token}`;

/** The connection as the settings page shows it: the address to paste in Ortho.ir, and whether the secret is saved. */
export async function orthoIrConnection(clinicId: number) {
    let c = await db().selectFrom('clinics').select(['ortho_ir_hook_token', 'ortho_ir_webhook_secret', 'ortho_ir_clinician_id']).where('id', '=', clinicId).executeTakeFirstOrThrow();
    if (!c.ortho_ir_hook_token) {
        await db().updateTable('clinics').set({ ortho_ir_hook_token: crypto.randomBytes(24).toString('base64url') }).where('id', '=', clinicId).where('ortho_ir_hook_token', 'is', null).execute();
        c = await db().selectFrom('clinics').select(['ortho_ir_hook_token', 'ortho_ir_webhook_secret', 'ortho_ir_clinician_id']).where('id', '=', clinicId).executeTakeFirstOrThrow();
    }
    return { webhook_url: config.appUrl + hookPath(c.ortho_ir_hook_token!), connected: !!c.ortho_ir_webhook_secret, clinician_id: c.ortho_ir_clinician_id };
}

const connectSchema = z.object({
    webhook_secret: z.string().trim().regex(/^whsec_[A-Za-z0-9_-]{16,}$/, 'رمز اتصال را همان‌طور که ارتو نشان داد (با whsec_) بچسبانید.').nullable().optional(),
    clinician_id: z.coerce.number().int().positive().nullable().optional(),
});

/**
 * Save the webhook secret (empty keeps the saved one) and whose time Ortho.ir bookings take.
 * Errors: 422 for a malformed secret or a clinician not on this clinic's staff.
 * Side effect: audit `ortho_ir.connected` (never the secret).
 */
export async function connectOrthoIr(user: AuthUser, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(connectSchema, input);
    if (v.clinician_id) {
        const s = await db().selectFrom('staff').select('id').where('id', '=', v.clinician_id).where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).where('role', 'in', DOCTOR_ROLES).where('is_active', '=', 1).executeTakeFirst();
        if (!s) throw ValidationError.of('clinician_id', 'این پزشک در مطب شما نیست.');
    }
    await db()
        .updateTable('clinics')
        .set({ ...(v.webhook_secret ? { ortho_ir_webhook_secret: seal(v.webhook_secret) } : {}), ortho_ir_clinician_id: v.clinician_id ?? null, updated_at: new Date() })
        .where('id', '=', clinicId)
        .execute();
    await audit('ortho_ir.connected', { type: 'clinic', id: clinicId }, { secret: !!v.webhook_secret, clinician: v.clinician_id ?? null });
}

/**
 * Keep the webhook secret of a key the clinic itself just made in «ارتو» → «اتصال نرم‌افزار»
 * (decisions/0039), when that key's webhook is this clinic's own intake address. The address is
 * matched by its path, the token being the part that names the clinic: an https front or a
 * different host name for the same server (the clinic may be reached through a proxy) still counts.
 * Result: whether the secret was saved; a key for any other address leaves the connection as it is.
 * The clinician choice is untouched. Side effect: audit `ortho_ir.connected` with `via: 'key'`
 * (never the secret).
 */
export async function adoptOrthoIrWebhookSecret(user: AuthUser, webhookUrl: string | null, secret: string | null): Promise<boolean> {
    const clinicId = user.clinic!.clinicId;
    if (!webhookUrl || !secret || !/^whsec_[A-Za-z0-9_-]{16,}$/.test(secret)) return false;
    const { ortho_ir_hook_token: token } = await db().selectFrom('clinics').select('ortho_ir_hook_token').where('id', '=', clinicId).executeTakeFirstOrThrow();
    if (!token || pathOf(webhookUrl) !== hookPath(token)) return false;
    await db().updateTable('clinics').set({ ortho_ir_webhook_secret: seal(secret), updated_at: new Date() }).where('id', '=', clinicId).execute();
    await audit('ortho_ir.connected', { type: 'clinic', id: clinicId }, { secret: true, via: 'key' });
    return true;
}

/** The path of an address with no trailing slash, or '' for something that is not one. */
function pathOf(url: string): string {
    try {
        return new URL(url).pathname.replace(/\/+$/, '');
    } catch {
        return '';
    }
}

/** Forget the secret and give the clinic a new address: later deliveries to the old one are refused. Audited. */
export async function disconnectOrthoIr(user: AuthUser): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await db().updateTable('clinics').set({ ortho_ir_webhook_secret: null, ortho_ir_hook_token: null, updated_at: new Date() }).where('id', '=', clinicId).execute();
    await audit('ortho_ir.disconnected', { type: 'clinic', id: clinicId });
}

/** The visit as Ortho.ir's PMS API describes it (docs/integrations/BOOKING_API.md there); extra fields are ignored. */
const visitSchema = z.object({
    event: z.string(),
    appointment: z.object({
        id: z.string().min(1).max(80),
        leadCode: z.string().max(40).nullable().optional(),
        patientName: z.string().max(160).default(''),
        phone: z.string().max(20).nullable().optional(),
        status: z.string().max(20),
        slotStart: z.string().datetime({ offset: true }).nullable().optional(),
        durationMinutes: z.number().int().positive().max(480).nullable().optional(),
        preferredDate: z.string().nullable().optional(),
        // Tomans, as Ortho.ir's API has always said (its spec §6 Q7).
        deposit: z.object({ amount: z.number().nonnegative(), status: z.string().max(20), refId: z.string().max(80).nullable().optional() }).nullable().optional(),
    }),
});
type OrthoIrVisit = z.infer<typeof visitSchema>['appointment'];

function signatureValid(raw: Buffer, header: string | undefined, secret: string): boolean {
    const sent = Buffer.from((header ?? '').replace(/^sha256=/, ''), 'hex');
    const expected = crypto.createHmac('sha256', secret).update(raw).digest();
    return sent.length === expected.length && crypto.timingSafeEqual(sent, expected);
}

/**
 * Take one webhook delivery. Errors: 404 for an unknown address, 401 for a bad signature, 422 for a
 * body that is not an Ortho.ir visit. A clinic whose `ortho_ir` module is off answers 200 and keeps
 * nothing, so Ortho.ir stops retrying. A time the clinic cannot take is not an error for Ortho.ir
 * (answered 200, so it does not retry a clash forever): it is a task for reception.
 * Side effects: the lead, the external visit, its appointment, deposit credit or reception task, audit `ortho_ir.visit`;
 * on a mirror only a queued command (decisions/0365).
 */
export async function receiveOrthoIrHook(token: string, raw: Buffer, signature: string | undefined): Promise<{ kept: boolean }> {
    const clinic = await db().selectFrom('clinics').select(['id', 'ortho_ir_webhook_secret', 'ortho_ir_clinician_id']).where('ortho_ir_hook_token', '=', token).where('is_active', '=', 1).executeTakeFirst();
    if (!clinic?.ortho_ir_webhook_secret) throw new HttpError(404);
    if (!signatureValid(raw, signature, open(clinic.ortho_ir_webhook_secret)!)) throw new HttpError(401);
    if (!(await moduleOn(clinic.id, 'ortho_ir'))) return { kept: false };
    let body: unknown;
    try {
        body = JSON.parse(raw.toString('utf8'));
    } catch {
        throw new HttpError(422);
    }
    const { appointment: a } = parse(visitSchema, body);
    if (isMirror()) {
        await queueVisit(clinic.id, a.id, raw, body);
        return { kept: true };
    }
    await takeVisit(clinic, a);
    return { kept: true };
}

/**
 * On a mirror (decisions/0365) a delivery becomes a `lead.intake` command the clinic server applies with
 * `applyOrthoIrVisit`. Ortho.ir sends several events for one visit, so the key is the visit's id plus a hash of
 * the delivery: a retried delivery is the same command, a later event (moved, cancelled) a new one.
 */
async function queueVisit(clinicId: number, visitId: string, raw: Buffer, body: unknown): Promise<void> {
    const externalId = `${visitId}:${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16)}`;
    await enqueueCommand({ clinicId, type: 'lead.intake', idempotencyKey: `ortho_ir:${externalId}`.slice(0, 120), actor: { kind: 'ortho_ir' }, payload: { source: 'ortho_ir', external_id: externalId, body: body as Record<string, unknown> } });
}

/**
 * The clinic server applies a delivery the mirror took (the `lead.intake` command with source `ortho_ir`): the
 * mirror already checked the signature and the module; this keeps the lead, the visit and its block as a direct
 * delivery would. Errors: 404 for a clinic that is gone, 422 for a body that is not an Ortho.ir visit.
 */
export async function applyOrthoIrVisit(clinicId: number, body: unknown): Promise<void> {
    const clinic = await db().selectFrom('clinics').select(['id', 'ortho_ir_clinician_id']).where('id', '=', clinicId).executeTakeFirst();
    if (!clinic) throw new HttpError(404);
    await takeVisit(clinic, parse(visitSchema, body).appointment);
}

/**
 * One Ortho.ir visit into the clinic: the lead, the external visit, its appointment and any deposit credit or
 * reception task. Side effect: audit `ortho_ir.visit`.
 */
async function takeVisit(clinic: { id: number; ortho_ir_clinician_id: number | null }, a: OrthoIrVisit): Promise<void> {
    const name = a.patientName.trim() || 'بیمار ارتو';
    const cancelled = a.status === 'cancelled';
    const leadId = await recordExternalLead(clinic.id, {
        ref: `ortho-ir:${a.id}`,
        // The enquiry may have been brought over from Ortho.ir's lead list first (decisions/0032).
        sameAs: a.leadCode ? [orthoIrLeadRef(a.leadCode)] : [],
        name,
        mobile: a.phone ?? null,
        source: 'ortho_ir',
        interest: 'مشاورهٔ اول (ارتو)',
        // «نوبت گرفت» comes only from the clinic appointment's own booking (decisions/0309, 0303): a standing visit
        // seeds a new lead and leaves a known one as reception left it; a cancellation there still closes it.
        status: cancelled ? 'lost' : 'new',
        followStatus: cancelled,
        lostReason: 'لغو در ارتو',
    });
    const visitId = await keepVisit(clinic.id, a, name, leadId);
    const booked = await syncAppointment({ id: clinic.id, clinicianId: clinic.ortho_ir_clinician_id }, visitId, a, leadId);
    await noteDepositReturn(clinic.id, visitId, leadId, a);
    await audit('ortho_ir.visit', { type: 'lead', id: leadId }, { event: a.status, timed: !!a.slotStart, booked });
}

const startOf = (a: OrthoIrVisit): Date | null => (a.slotStart ? new Date(a.slotStart) : null);

/** Write the visit's row as Ortho.ir describes it now (one per clinic and Ortho.ir id). Result: its id. */
async function keepVisit(clinicId: number, a: OrthoIrVisit, name: string, leadId: number): Promise<number> {
    const startsAt = startOf(a);
    const endsAt = startsAt ? new Date(startsAt.getTime() + (a.durationMinutes ?? DEFAULT_MINUTES) * 60_000) : null;
    const row = { lead_code: a.leadCode ?? null, name, phone: a.phone ?? null, starts_at: startsAt, ends_at: endsAt, status: a.status, lead_id: leadId };
    const existing = await db().selectFrom('external_visits').select('id').where('clinic_id', '=', clinicId).where('source', '=', 'ortho_ir').where('external_id', '=', a.id).executeTakeFirst();
    if (existing) {
        await db().updateTable('external_visits').set({ ...row, updated_at: new Date() }).where('id', '=', existing.id).execute();
        return existing.id;
    }
    const r = await db().insertInto('external_visits').values({ clinic_id: clinicId, source: 'ortho_ir', external_id: a.id, block_id: null, ...row }).executeTakeFirstOrThrow();
    return Number(r.insertId);
}

/** What one delivery did to the clinic's calendar, for the audit row. */
type Booked = 'booked' | 'task' | 'cancelled' | 'over';

/**
 * Keep the clinic appointment in step with the visit (decisions/0309): book it through the booking core, move it,
 * or cancel it. A visit that cannot be booked (no time, no clinician chosen, no consultation type, or a clash with
 * the clinic's calendar) becomes a task for reception, never a booking over another one. A visit over there
 * (completed, no-show) changes nothing here: the clinic's calendar records what happened in the clinic.
 * A visit taken before 0309 gives up its schedule block first, so it is booked like any other.
 */
async function syncAppointment(clinic: { id: number; clinicianId: number | null }, visitId: number, a: OrthoIrVisit, leadId: number): Promise<Booked> {
    await releaseLegacyBlock(clinic.id, visitId);
    if (a.status === 'cancelled') {
        await cancelVisit(clinic.id, visitId);
        return 'cancelled';
    }
    if (RELEASED.has(a.status)) return 'over';
    const startsAt = startOf(a);
    const typeId = await consultTypeId(clinic.id);
    const why = !startsAt
        ? `ارتو برای این ویزیت ساعت نفرستاده است${a.preferredDate ? ` (روز دلخواه بیمار: ${a.preferredDate})` : ''}؛ با بیمار هماهنگ کنید و نوبت را ثبت کنید.`
        : !clinic.clinicianId
          ? 'پزشک نوبت‌های ارتو در «اتصال به ارتو» انتخاب نشده است؛ نوبت را با پزشک درست ثبت کنید.'
          : !typeId
            ? 'نوع نوبت «مشاوره» در مطب فعال نیست؛ نوبت را دستی ثبت کنید.'
            : null;
    if (why) {
        await raiseClash(clinic.id, visitId, leadId, startsAt, why);
        return 'task';
    }
    try {
        await book(clinic.id, clinic.clinicianId!, typeId!, visitId, leadId, startsAt!, a);
        return 'booked';
    } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        await raiseClash(clinic.id, visitId, leadId, startsAt, Object.values(e.errors)[0] ?? 'این ساعت در تقویم مطب آزاد نیست.');
        return 'task';
    }
}

/**
 * Book, keep or move the visit's appointment at `startsAt` in one transaction, under the visit row's lock so two
 * deliveries at once book once. The record is the lead's (a consultee made for it when it has none, recordOfLead);
 * the deposit paid on Ortho.ir is credited once. Errors: ValidationError from the booking core (nothing is kept).
 */
async function book(clinicId: number, clinicianId: number, typeId: number, visitId: number, leadId: number, startsAt: Date, a: OrthoIrVisit): Promise<void> {
    const actor = { kind: 'ortho_ir', clinicId } as const;
    const day = localDate(startsAt);
    const start = hhmm(localMinutes(startsAt));
    await ensureDays(clinicId, [day]);
    await transaction(async (tx) => {
        const v = await tx.selectFrom('external_visits').select(['appointment_id', 'deposit_payment_id']).where('id', '=', visitId).forUpdate().executeTakeFirstOrThrow();
        const current = v.appointment_id ? await tx.selectFrom('appointments').select(['id', 'patient_id', 'starts_at', 'clinician_id', 'status']).where('id', '=', v.appointment_id).executeTakeFirst() : undefined;
        let appointmentId: number;
        let patientId: number;
        if (current && UPCOMING.includes(current.status as Status)) {
            patientId = current.patient_id;
            const same = localDate(current.starts_at) === day && hhmm(localMinutes(current.starts_at)) === start && current.clinician_id === clinicianId;
            appointmentId = same ? current.id : await moveFromOutside(tx, actor, current.id, { day, start, clinician_id: clinicianId, reason: 'جابه‌جایی در ارتو' });
        } else {
            patientId = await recordOfLead(tx, clinicId, leadId);
            appointmentId = (await placeFromOutside(tx, actor, { patient_id: patientId, appointment_type_id: typeId, day, start, clinician_id: clinicianId, link_stage: false, note: 'نوبت از ارتو' })).id;
        }
        const depositId = v.deposit_payment_id ?? (await creditDeposit(tx, clinicId, patientId, appointmentId, a));
        await tx.updateTable('external_visits').set({ appointment_id: appointmentId, deposit_payment_id: depositId, conflict: null }).where('id', '=', visitId).execute();
        await closeTasks(tx, { clinicId, sourceRef: clashRef(visitId), doneBy: null });
    });
}

/**
 * The deposit the patient paid on Ortho.ir, as a credit on the clinic appointment (pm.md §7, owner's go 2026-11-10):
 * Ortho.ir's tomans become rials here, at the boundary. Null while nothing is paid.
 */
async function creditDeposit(tx: Tx, clinicId: number, patientId: number, appointmentId: number, a: OrthoIrVisit): Promise<number | null> {
    if (a.deposit?.status !== 'paid' || !a.deposit.amount) return null;
    return creditOutsideDeposit(tx, { clinicId, patientId, appointmentId, method: 'ortho_ir', amount: Math.round(a.deposit.amount * 10), refId: a.deposit.refId ?? null });
}

/**
 * Ortho.ir gave a credited deposit back: finance writes the matching «بازگشت وجه» in the patient's ledger, since the
 * ledger is only added to by hand for money that moved outside the clinic (ledger.ts). Asked once per visit.
 */
async function noteDepositReturn(clinicId: number, visitId: number, leadId: number, a: OrthoIrVisit): Promise<void> {
    if (a.deposit?.status !== 'refunded' && a.deposit?.status !== 'refund_due') return;
    const v = await db().selectFrom('external_visits as v').innerJoin('payments as p', 'p.id', 'v.deposit_payment_id').select(['p.patient_id', 'p.amount']).where('v.id', '=', visitId).executeTakeFirst();
    if (!v) return;
    const ref = `ortho-ir:${visitId}:deposit-return`;
    if (await db().selectFrom('tasks').select('id').where('clinic_id', '=', clinicId).where('source_ref', '=', ref).executeTakeFirst()) return;
    await createTask({
        clinicId,
        patientId: v.patient_id,
        leadId,
        role: 'finance',
        source: 'scheduling',
        sourceRef: ref,
        title: 'بیعانهٔ ارتو به بیمار برگشت',
        body: `ارتو بیعانهٔ ${Math.round(v.amount / 10).toLocaleString('fa-IR')} تومانی این بیمار را برگرداند؛ در دفتر بیمار «بازگشت وجه» همین مبلغ را ثبت کنید.`,
    });
}

/** Cancel the visit's appointment, if it has one still to come. */
async function cancelVisit(clinicId: number, visitId: number): Promise<void> {
    await transaction(async (tx) => {
        const v = await tx.selectFrom('external_visits').select('appointment_id').where('id', '=', visitId).forUpdate().executeTakeFirstOrThrow();
        if (v.appointment_id) await cancelFromOutside(tx, { kind: 'ortho_ir', clinicId }, v.appointment_id, 'لغو در ارتو');
        await tx.updateTable('external_visits').set({ conflict: null }).where('id', '=', visitId).execute();
        await closeTasks(tx, { clinicId, sourceRef: clashRef(visitId), doneBy: null });
    });
}

/** One open reception task per visit that is not in the calendar. */
const clashRef = (visitId: number) => `ortho-ir:${visitId}:unbooked`;

/**
 * The visit could not be booked: keep why on its row (the settings list shows it) and ask reception, once while the
 * task is open, to book it by hand or agree another time with the patient. The lead keeps its status: it is
 * «نوبت گرفت» only once a real appointment exists (decisions/0303).
 */
async function raiseClash(clinicId: number, visitId: number, leadId: number, startsAt: Date | null, why: string): Promise<void> {
    await db().updateTable('external_visits').set({ conflict: why.slice(0, 300) }).where('id', '=', visitId).execute();
    const when = startsAt ? `${jalaliLabel(localDate(startsAt))} ساعت ${hhmm(localMinutes(startsAt))}` : 'بدون ساعت';
    await createTask({ clinicId, leadId, role: 'reception', source: 'scheduling', sourceRef: clashRef(visitId), title: 'نوبت ارتو در تقویم ثبت نشد', body: `${when}: ${why}`, link: `/leads/${leadId}` });
}

/**
 * A visit taken before decisions/0309 held the clinician's time with a schedule block. Old blocks stay until the
 * visit's next delivery (decided by the development team under the owner's go 2026-11-10; to review): then the block is
 * removed and the visit goes through the booking core like a new one.
 */
async function releaseLegacyBlock(clinicId: number, visitId: number): Promise<void> {
    const v = await db().selectFrom('external_visits').select('block_id').where('id', '=', visitId).executeTakeFirstOrThrow();
    if (!v.block_id) return;
    await db().deleteFrom('schedule_blocks').where('id', '=', v.block_id).where('clinic_id', '=', clinicId).execute();
    await db().updateTable('external_visits').set({ block_id: null }).where('id', '=', visitId).execute();
}

/** The clinic's active consultation visit type, the one an Ortho.ir first visit is booked as; null when none. */
async function consultTypeId(clinicId: number): Promise<number | null> {
    const t = await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', clinicId).where('code', '=', CONSULT_CODE).where('is_active', '=', 1).orderBy('id').executeTakeFirst();
    return t?.id ?? null;
}

/** Ortho.ir visits from today on, for the settings page's list: whether each is in the calendar, or why not. */
export async function upcomingOrthoIrVisits(clinicId: number) {
    const today = new Date(Date.now() - 12 * 3600_000);
    return db()
        .selectFrom('external_visits')
        .select(['id', 'name', 'phone', 'starts_at', 'status', 'lead_id', 'appointment_id', 'block_id', 'conflict'])
        .where('clinic_id', '=', clinicId)
        .where('source', '=', 'ortho_ir')
        .where((eb) => eb.or([eb('starts_at', '>=', today), eb('starts_at', 'is', null)]))
        .orderBy('starts_at')
        .limit(50)
        .execute();
}
