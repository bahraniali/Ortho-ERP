/**
 * How the clinic server applies each command a mirror queued (decisions/0365, contract §10.4). Loaded by
 * commands.ts on first use; each handler calls the existing domain function as the person who asked, so every
 * rule (slots, payment gates, lead dedupe, permissions) is checked here, on the one writer.
 *
 * Rules:
 * - each handler passes the command's own key to a domain function that keeps its own transaction (the
 *   appointment's idempotency key is the command id; a payment is found by its authority; a lead by its
 *   external ref; a photo by `app-photo:<id>`; a message's task by `app-message:<id>`), so a retry never doubles;
 * - a booking refused by the clinic's rules is rejected with a Persian reason and the patient is told by SMS
 *   after the result is committed; a time taken meanwhile gets «این نوبت دیگر آزاد نیست…»;
 * - a verified payment is never rejected for being late: the money was taken, so it is recorded and reception
 *   gets the task to rebook or refund, as a late direct payment does.
 * Never: send an SMS before the outcome is committed, or act for staff without loading that person's membership.
 * `audit.event` is mirror-mode's handler, registered there.
 */
import { afterCommit, db, type Tx } from '../../db/index.js';
import { openBuffer } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { jalaliLabel } from '../../lib/time.js';
import { saveAppPhoto } from '../app/telePhotos.js';
import { loadAuthUser, type AuthUser } from '../identity/users.js';
import { sendClinicMessage } from '../messaging/core.js';
import { applyOrthoIrVisit } from '../ortho/orthoIr.js';
import { appendPatientNote } from '../patients/patients.js';
import { recordVerifiedOnlinePayment } from '../payments/payments.js';
import { portalBook, type PortalIdentity } from '../portal/portal.js';
import { REASON_LABELS } from '../scheduling/slots.js';
import { receiveSmileLead } from '../smile/smile.js';
import { createTask } from '../tasks/tasks.js';
import { SLOT_TAKEN } from './commandIntake.js';
import { refusalReason, registerCommandHandler, type Command, type CommandOutcome } from './commands.js';

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const num = (v: unknown): number => Number(v);

/** A time the booking rules refused because it is not free (any of the slot reasons): the fixed sentence. */
function bookingReason(e: unknown): string | null {
    const reason = refusalReason(e);
    if (reason === null) return null;
    const slotFailure = e instanceof ValidationError && 'start' in e.errors && Object.values(REASON_LABELS).some((label) => reason.startsWith(label));
    return slotFailure ? SLOT_TAKEN : reason;
}

/** The person the portal or the app acted as when they asked. */
function portalWho(cmd: Command): PortalIdentity {
    const p = cmd.payload;
    const who: PortalIdentity = { clinicId: cmd.clinicId, mobile: cmd.actor.mobile ?? str(p.mobile) };
    if (p.app_patient_id) {
        who.appPatientId = num(p.app_patient_id);
        if (p.app_rights) who.appRights = p.app_rights as PortalIdentity['appRights'];
    }
    return who;
}

/** `portal.booking`: book through the portal's own rules; a refusal is told to the patient by SMS. */
async function portalBooking(cmd: Command): Promise<CommandOutcome> {
    const p = cmd.payload;
    try {
        // Booked in an earlier round whose result row was lost: the stage is no longer open, so look first.
        const id = (await bookedBy(cmd)) ?? (await portalBook(portalWho(cmd), { stage_instance_id: num(p.stage_instance_id), day: str(p.day), start: str(p.start), idempotency_key: cmd.id })).id;
        const a = await db().selectFrom('appointments').select('status').where('id', '=', id).executeTakeFirst();
        return { status: 'applied', result: { appointment_id: id, appointment_status: a?.status ?? null } };
    } catch (e) {
        const reason = bookingReason(e);
        if (reason === null) throw e;
        const to = cmd.actor.mobile ?? str(p.mobile);
        if (to) afterCommit(() => tellRefusal(cmd, to, `درخواست نوبت ${jalaliLabel(str(p.day))} ساعت ${str(p.start)}: ${reason}`));
        return { status: 'rejected', reason };
    }
}

/** The visit this command already booked (its id is the visit's idempotency key), if any. */
async function bookedBy(cmd: Command): Promise<number | null> {
    const row = await db().selectFrom('appointments').select('id').where('clinic_id', '=', cmd.clinicId).where('idempotency_key', '=', cmd.id).executeTakeFirst();
    return row?.id ?? null;
}

/** The SMS of a refused request; a clinic without a wallet or an unreachable Core only loses the SMS. */
async function tellRefusal(cmd: Command, to: string, text: string): Promise<void> {
    try {
        const clinic = await db().selectFrom('clinics').select('name').where('id', '=', cmd.clinicId).executeTakeFirstOrThrow();
        await sendClinicMessage(cmd.clinicId, { to, text: `${clinic.name}\n${text}`, key: `command-${cmd.id}-rejected`, channel: 'sms' });
    } catch (e) {
        logger.warn({ err: e, command: cmd.id }, 'refused request SMS not sent');
    }
}

/** `payment.online`: a payment the mirror verified with Zarinpal, recorded once. */
async function onlinePayment(cmd: Command): Promise<CommandOutcome> {
    const p = cmd.payload;
    const r = await recordVerifiedOnlinePayment({
        clinicId: cmd.clinicId,
        appointmentId: num(p.appointment_id),
        patientId: num(p.patient_id),
        amount: num(p.amount_rials),
        authority: str(p.authority),
        refId: p.ref_id === null || p.ref_id === undefined ? null : str(p.ref_id),
        cardPan: p.card_pan === null || p.card_pan === undefined ? null : str(p.card_pan),
        mobile: cmd.actor.mobile ?? str(p.mobile),
    });
    return { status: 'applied', result: { payment_id: r.paymentId, state: r.state } };
}

/** `lead.intake`: Smile's lead or Ortho.ir's visit, through their own intake. */
async function leadIntake(cmd: Command): Promise<CommandOutcome> {
    const source = str(cmd.payload.source);
    const body = cmd.payload.body ?? {};
    if (source === 'smile') {
        // The lead names its clinic; a command queued for one clinic never makes a lead in another.
        if (Number((body as { clinic_id?: unknown }).clinic_id) !== cmd.clinicId) throw ValidationError.of('clinic_id', 'این متقاضی برای مطب دیگری است.');
        const r = await receiveSmileLead(body);
        return { status: 'applied', result: { lead_id: r.lead_id } };
    }
    if (source === 'ortho_ir') {
        await applyOrthoIrVisit(cmd.clinicId, body);
        return { status: 'applied' };
    }
    throw ValidationError.of('source', 'منبع این متقاضی شناخته نیست.');
}

/** The staff member who asked, as a signed-in user of this clinic. 404 when they are no longer staff here. */
async function staffOf(cmd: Command): Promise<AuthUser> {
    const user = cmd.actor.userId ? await loadAuthUser(cmd.actor.userId, cmd.clinicId) : null;
    if (!user?.clinic || user.clinic.clinicId !== cmd.clinicId) throw new HttpError(404, 'این همکار دیگر در مطب فعال نیست.');
    return user;
}

/** `doctor.note`: a line in the record's notes, as the staff member who wrote it. */
async function doctorNote(cmd: Command, tx: Tx): Promise<CommandOutcome> {
    await appendPatientNote(await staffOf(cmd), num(cmd.payload.patient_id), str(cmd.payload.text), tx);
    return { status: 'applied' };
}

/** `app.photo`: an accepted app photo into the record, as the clinician who accepted it. */
async function appPhoto(cmd: Command): Promise<CommandOutcome> {
    if (!cmd.file) throw new Error('app.photo without its file');
    const p = cmd.payload;
    const patient = await db().selectFrom('patients').select('id').where('id', '=', num(p.patient_id)).where('clinic_id', '=', cmd.clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404, 'بیمار این عکس در مطب پیدا نشد.');
    // Saved in an earlier round whose result row was lost: storing it again would leave an unused file.
    const known = await db().selectFrom('documents').select('id').where('clinic_id', '=', cmd.clinicId).where('source_ref', '=', `app-photo:${num(p.external_id)}`).executeTakeFirst();
    if (known) return { status: 'applied', result: { saved: false } };
    const saved = await saveAppPhoto(cmd.clinicId, patient.id, { id: num(p.external_id), view: str(p.view), takenAt: p.taken_at ? str(p.taken_at) : null }, openBuffer(cmd.file), cmd.actor.userId ?? null);
    return { status: 'applied', result: { saved } };
}

/**
 * `app.message`: a patient's message from the app that reached the cloud. Messages live in ORTHO Lab and staff
 * read them there, so the clinic server only makes sure someone answers: one task per message for reception.
 */
async function appMessage(cmd: Command, tx: Tx): Promise<CommandOutcome> {
    const p = cmd.payload;
    const patient = await tx.selectFrom('patients').select('id').where('id', '=', num(p.patient_id)).where('clinic_id', '=', cmd.clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404, 'بیمار این پیام در مطب پیدا نشد.');
    const taskId = await createTask({ clinicId: cmd.clinicId, patientId: patient.id, role: 'reception', source: 'app', title: 'پیام بیمار از اپ', body: str(p.text).slice(0, 2000), sourceRef: `app-message:${str(p.external_id)}`, link: '/app/inbox' }, tx);
    return { status: 'applied', result: { task_id: taskId } };
}

registerCommandHandler('portal.booking', portalBooking);
registerCommandHandler('payment.online', onlinePayment);
registerCommandHandler('lead.intake', leadIntake);
registerCommandHandler('doctor.note', doctorNote);
registerCommandHandler('app.photo', appPhoto);
registerCommandHandler('app.message', appMessage);
