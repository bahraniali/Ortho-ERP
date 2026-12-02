/**
 * Appointment reminders (roadmap phase 1.4, decisions/0008): some hours before a confirmed visit
 * the patient gets one message through Ortho Core with a link to say «می‌آیم» or to cancel.
 *
 * Responsible for: finding the reminders that are due, sending each once, and the patient's
 * answer from the link (confirm, or cancel under the clinic's cancel.patient rule).
 *
 * Rules it guarantees:
 * - a reminder is sent at most once per appointment, offset and start time: a row in
 *   appointment_reminders is claimed before Core is called, and Core's idempotency key covers a
 *   retry after a timeout; moving the visit makes a new start time and so a new reminder;
 * - a visit booked after its reminder moment gets no reminder for that offset (it was just made);
 * - only confirmed visits are reminded; a visit waiting for payment gets payment notices instead;
 * - the link carries the appointment and its start time, signed with a key derived from APP_KEY:
 *   it stops working when the visit is moved, cancelled or over, and nothing is stored per link.
 *
 * Never: put more than the patient's first name in a message, or let the link show anything but
 * that one visit. Off for a clinic whose wallet is not connected or whose policy is 'off'.
 */
import { db, sql } from '../../db/index.js';
import { linkSignatureValid } from '../../lib/crypto.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { audit } from '../audit/audit.js';
import { policy } from '../policies/policies.js';
import { cancelAsPatient } from '../scheduling/booking.js';
import { STATUSES, UPCOMING, type Status } from '../scheduling/types.js';
import { CoreApiError, sendClinicMessage, worthRetrying } from './core.js';
import { persianDigits, recipientOf, reminderLink, reminderToken, visitTimeLabel } from './visitText.js';

export { reminderLink, reminderToken, visitTimeLabel };

const BATCH = 100;

/** The message text: clinic, first name, time and the link. Kept short, it is paid per SMS part. */
export function reminderText(clinicName: string, firstName: string, startsAt: Date, link: string): string {
    return `${clinicName}: یادآوری نوبت ${firstName}، ${visitTimeLabel(startsAt)}. تأیید یا لغو:\n${link}`;
}

/** Confirmed visits of one clinic that reach their `hours`-before moment by `now` and have no reminder yet. */
function dueAppointments(clinicId: number, hours: number, now: Date) {
    return db()
        .selectFrom('appointments as a')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .select(['a.id', 'a.patient_id', 'a.starts_at', 'p.first_name'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.status', '=', 'confirmed')
        .where('a.starts_at', '>', now)
        .where('a.starts_at', '<=', new Date(now.getTime() + hours * 3600_000))
        .where(sql<boolean>`a.created_at <= DATE_SUB(a.starts_at, INTERVAL ${hours} HOUR)`)
        .where((eb) => eb.not(eb.exists(eb.selectFrom('appointment_reminders as r').select('r.id').whereRef('r.appointment_id', '=', 'a.id').whereRef('r.starts_at', '=', 'a.starts_at').where('r.before_hours', '=', hours))))
        .orderBy('a.starts_at')
        .limit(BATCH)
        .execute();
}

/**
 * Send every reminder that is due. Safe to run from several places at once: each reminder is
 * claimed by inserting its row first. A Core outage releases the claim so the next run retries;
 * a refusal (empty wallet, messaging switched off) is recorded as failed and not retried.
 * Returns how many were sent. Side effects: messages charged to the clinic's wallet in Core.
 */
export async function sendDueReminders(now = new Date()): Promise<number> {
    const clinics = await db().selectFrom('clinics').select(['id', 'name']).where('is_active', '=', 1).where('core_account_id', 'is not', null).execute();
    let sent = 0;
    for (const clinic of clinics) {
        const rule = await policy(clinic.id, 'reminders.schedule');
        if (rule.mode === 'off') continue;
        for (const hours of new Set(rule.before_hours)) {
            for (const a of await dueAppointments(clinic.id, hours, now)) {
                if (await remindOnce(clinic, a, hours, rule.mode)) sent++;
            }
        }
    }
    return sent;
}

async function remindOnce(clinic: { id: number; name: string }, a: { id: number; patient_id: number; starts_at: Date; first_name: string }, hours: number, mode: 'auto' | 'sms'): Promise<boolean> {
    const claim = await db().insertInto('appointment_reminders').ignore().values({ clinic_id: clinic.id, appointment_id: a.id, before_hours: hours, starts_at: a.starts_at, status: 'sending' }).executeTakeFirst();
    if (!Number(claim.numInsertedOrUpdatedRows)) return false;
    const row = db().updateTable('appointment_reminders').where('appointment_id', '=', a.id).where('before_hours', '=', hours).where('starts_at', '=', a.starts_at);
    const to = await recipientOf(a.patient_id);
    if (!to) {
        await row.set({ status: 'skipped', error: 'no mobile' }).execute();
        return false;
    }
    try {
        const key = `appointment-${a.id}-reminder-${hours}h-${Math.floor(a.starts_at.getTime() / 1000)}`;
        const { message } = await sendClinicMessage(clinic.id, { to, text: reminderText(clinic.name, a.first_name, a.starts_at, reminderLink(clinic.id, a.id, a.starts_at)), key, channel: mode });
        await row.set({ status: 'sent', core_message_id: message.id, error: null }).execute();
        return true;
    } catch (e) {
        if (!(e instanceof CoreApiError)) throw e;
        if (worthRetrying(e)) {
            await db().deleteFrom('appointment_reminders').where('appointment_id', '=', a.id).where('before_hours', '=', hours).where('starts_at', '=', a.starts_at).where('status', '=', 'sending').execute();
        } else {
            await row.set({ status: 'failed', error: `${e.code}: ${e.message}`.slice(0, 255) }).execute();
        }
        logger.warn({ clinic: clinic.id, appointment: a.id, status: e.status, code: e.code }, 'reminder not sent');
        return false;
    }
}

/** The visit a reminder link points to, if the link is genuine and the visit still starts then. */
async function visitOfLink(token: string) {
    const m = /^(\d+)\.(\d+)\.([\w-]{22})$/.exec(token);
    if (!m || !linkSignatureValid(`${m[1]}.${m[2]}`, m[3])) throw new HttpError(404);
    const a = await db()
        .selectFrom('appointments as a')
        .innerJoin('clinics as c', 'c.id', 'a.clinic_id')
        .innerJoin('patients as p', 'p.id', 'a.patient_id')
        .innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id')
        .select(['a.id', 'a.clinic_id', 'a.patient_id', 'a.status', 'a.starts_at', 'a.appointment_type_id', 'a.patient_confirmed_at', 'c.name as clinic_name', 'c.phone as clinic_phone', 'p.first_name', 't.name as type_name'])
        .where('a.id', '=', Number(m[1]))
        .executeTakeFirst();
    // A moved visit has a new start, so the old link names a time that no longer exists.
    if (!a || Math.floor(a.starts_at.getTime() / 1000) !== Number(m[2])) throw new HttpError(404);
    return a;
}

/** The clinic a reminder link belongs to; 404 for a forged or stale link. Lets the app's bridge check the link is this clinic's. */
export async function reminderClinicId(token: string): Promise<number> {
    return (await visitOfLink(token)).clinic_id;
}

/** Whether the patient may still cancel this visit themselves (the clinic's cancel.patient rule). */
async function cancelOpen(a: { clinic_id: number; starts_at: Date; appointment_type_id: number }, now = new Date()): Promise<{ open: boolean; hours: number | null }> {
    const rule = await policy(a.clinic_id, 'cancel.patient', { appointmentTypeId: a.appointment_type_id });
    const open = rule.mode === 'until' && a.starts_at.getTime() - now.getTime() >= rule.hours * 3600_000;
    return { open, hours: rule.mode === 'until' ? rule.hours : null };
}

/** What the reminder page shows: the one visit, its state and what the patient can still do. */
export async function reminderView(token: string, now = new Date()) {
    const a = await visitOfLink(token);
    const upcoming = UPCOMING.includes(a.status as Status) && a.starts_at > now;
    const cancel = await cancelOpen(a, now);
    return {
        clinic: { name: a.clinic_name, phone: a.clinic_phone },
        visit: { first_name: a.first_name, type: a.type_name, when: visitTimeLabel(a.starts_at), status: a.status, status_label: STATUSES[a.status as Status] ?? a.status },
        upcoming,
        confirmed_by_patient: !!a.patient_confirmed_at,
        can_cancel: upcoming && cancel.open,
        cancel_hours: cancel.hours,
    };
}

/** «می‌آیم»: record that the patient will come. Repeating it changes nothing. Audited. */
export async function confirmFromReminder(token: string, now = new Date()): Promise<void> {
    const a = await visitOfLink(token);
    if (!UPCOMING.includes(a.status as Status) || a.starts_at <= now) throw ValidationError.of('visit', 'این نوبت دیگر قابل تأیید نیست.');
    if (a.patient_confirmed_at) return;
    await db().updateTable('appointments').set({ patient_confirmed_at: now }).where('id', '=', a.id).execute();
    await audit('appointment.patient_confirmed', { type: 'appointment', id: a.id }, { source: 'reminder' });
}

/**
 * Cancel from the reminder link, under the clinic's cancel.patient rule, exactly as the portal
 * does (a paid visit gets a refund task for finance). Throws ValidationError when too late.
 */
export async function cancelFromReminder(token: string): Promise<void> {
    const a = await visitOfLink(token);
    const mobile = (await recipientOf(a.patient_id)) ?? '';
    await cancelAsPatient({ kind: 'patient', clinicId: a.clinic_id, mobile }, a.id, async (locked) => {
        const { open, hours } = await cancelOpen({ clinic_id: a.clinic_id, starts_at: locked.starts_at, appointment_type_id: locked.appointment_type_id });
        if (!open) throw ValidationError.of('visit', hours === null ? 'لغو این نوبت فقط از طریق پذیرش مطب ممکن است.' : `لغو تا ${persianDigits(String(hours))} ساعت مانده به نوبت ممکن است؛ اکنون با مطب تماس بگیرید.`);
    });
}
