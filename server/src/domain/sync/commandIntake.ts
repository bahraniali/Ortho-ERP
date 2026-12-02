/**
 * The mirror's side of the entry points that become commands (decisions/0365, contract §10.4): a portal or app
 * booking becomes a request the clinic server confirms, a note written from home goes to the record through the
 * clinic server, and the patient sees their requests while they wait. Payments, Smile's leads, Ortho.ir's hook
 * and app photos queue their commands in their own modules (payments.ts, smile.ts, orthoIr.ts, telePhotos.ts).
 *
 * Rules: on a mirror nothing here writes anything but `sync_commands`; what a mirror can check without writing
 * (the stage is bookable, the time looks free) it checks at once, so the patient hears of an obvious problem now
 * rather than by SMS; the clinic server checks everything again when it applies the command. On a writer these
 * functions act directly.
 * Never: tell a patient a request is confirmed before the clinic server's answer has arrived.
 */
import { sql } from 'kysely';
import { db } from '../../db/index.js';
import { open } from '../../lib/crypto.js';
import { readJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { hhmm, jalaliLabel } from '../../lib/time.js';
import { isMirror } from '../edition/edition.js';
import type { AuthUser } from '../identity/users.js';
import { appendPatientNote } from '../patients/patients.js';
import { portalBookable, type PortalIdentity } from '../portal/portal.js';
import { availability } from '../scheduling/availability.js';
import { enqueueCommand } from './commands.js';

/** The flash after a booking request on a mirror. */
export const BOOKING_REQUESTED = 'درخواست نوبت شما ثبت شد و پس از تأیید مطب، نتیجه برایتان پیامک می‌شود.';
/** What the patient sees after paying on a mirror, until the clinic server records the payment. */
export const PAYMENT_FORWARDED = 'پرداخت شما ثبت شد و به مطب فرستاده می‌شود.';
/** The reason a booking request is refused when its time was taken meanwhile (contract §10.4), SMS-ready. */
export const SLOT_TAKEN = 'این نوبت دیگر آزاد نیست؛ لطفاً زمان دیگری انتخاب کنید.';

/**
 * The session routes a mirror lets write, because they only queue commands (for mirror-mode's write guard,
 * contract §10.5). The signed APIs (/api/smile/v1, /api/app/v1, /hooks/ortho-ir) are mounted before sessions,
 * outside the guard; their writes are queued commands too.
 */
export const COMMAND_WRITE_ENTRY_POINTS: { routeNames: string[]; pathPrefixes: string[] } = {
    routeNames: ['portal.book', 'portal.pay.online', 'app.photos.review', 'app.photos.save'],
    pathPrefixes: [],
};

/** A booking as the portal and the app send it. */
export interface BookingRequestInput {
    stage_instance_id: number;
    day: string;
    start: string;
    idempotency_key?: string | null;
}

/**
 * On a mirror: check what can be checked without writing (the stage is this person's to book, the day is open,
 * the time is among the free ones now) and queue a `portal.booking` command. Result: the command's id and
 * whether it is new (the same request again answers the first). Errors: 404/403 as the portal's booking, 422 on
 * `day` or on `start` («این نوبت دیگر آزاد نیست…»). Without a client key the request is keyed by the stage and
 * the time, so a double submit is one request.
 */
export async function requestPortalBooking(who: PortalIdentity, input: BookingRequestInput): Promise<{ id: string; created: boolean }> {
    if (!isMirror()) throw new Error('requestPortalBooking runs only on a mirror');
    const { patientId, typeId } = await portalBookable(who, input);
    const days = await availability(who.clinicId, typeId, input.day, input.day, { source: 'patient' });
    const free = days.some((d) => d.day === input.day && d.slots.some((s) => hhmm(s.start) === input.start));
    if (!free) throw ValidationError.of('start', SLOT_TAKEN);
    const clientKey = input.idempotency_key?.trim() || `${input.stage_instance_id}:${input.day}:${input.start}`;
    return enqueueCommand({
        clinicId: who.clinicId,
        type: 'portal.booking',
        idempotencyKey: `portal:${who.mobile}:${clientKey}`.slice(0, 120),
        actor: { kind: 'portal', mobile: who.mobile },
        payload: {
            patient_id: patientId,
            stage_instance_id: Number(input.stage_instance_id),
            day: input.day,
            start: input.start,
            mobile: who.mobile,
            // The app acts for one attached patient with its own rights (decisions/0025, 0033); the clinic server needs them to act the same.
            ...(who.appPatientId ? { app_patient_id: who.appPatientId, app_rights: who.appRights ?? null } : {}),
        },
    });
}

/** A booking request the patient is waiting on, or one the clinic refused, as the portal lists it. */
export interface BookingRequestView {
    id: string;
    patient_id: number;
    day: string;
    day_label: string;
    start: string;
    status: 'pending' | 'rejected';
    reason: string | null;
}

/** How far back the portal lists requests; a refused one is told by SMS too. */
const REQUESTS_DAYS = 14;

/**
 * The booking requests this person made at this clinic on the mirror in the last two weeks that are still
 * waiting or were refused (an accepted one shows as a visit once it syncs back), newest first.
 */
export async function portalBookingRequests(who: PortalIdentity): Promise<BookingRequestView[]> {
    const rows = await db()
        .selectFrom('sync_commands as c')
        .leftJoin('sync_command_results as r', 'r.command_id', 'c.id')
        .select(['c.id', 'c.payload_sealed', 'r.status as result_status', 'r.reason'])
        .where('c.clinic_id', '=', who.clinicId)
        .where('c.type', '=', 'portal.booking')
        .where('c.created_at', '>=', new Date(Date.now() - REQUESTS_DAYS * 86400_000))
        .where(sql<string>`JSON_VALUE(c.actor, '$.mobile')`, '=', who.mobile)
        .where((eb) => eb.or([eb('r.status', 'is', null), eb('r.status', '=', 'rejected')]))
        .orderBy('c.id', 'desc')
        .limit(20)
        .execute();
    return rows.map((r) => {
        const p = readJson<{ patient_id?: number; day?: string; start?: string }>(open(r.payload_sealed), {});
        const day = p.day ?? '';
        return { id: r.id, patient_id: Number(p.patient_id), day, day_label: day ? jalaliLabel(day) : '', start: p.start ?? '', status: r.result_status === 'rejected' ? 'rejected' : 'pending', reason: r.reason ?? null };
    });
}

/**
 * A note for the patient's record written by a staff member (the generic `doctor.note`). On a writer it is added
 * at once; on a mirror it is queued and the clinic server adds it as that person. `clientKey` makes a resubmit
 * the same note. Errors: 404 for another clinic's patient, 422 for an empty note.
 */
export async function requestDoctorNote(user: AuthUser, patientId: number, text: string, clientKey: string): Promise<{ queued: boolean }> {
    if (!isMirror()) {
        await appendPatientNote(user, patientId, text);
        return { queued: false };
    }
    const clinicId = user.clinic!.clinicId;
    if (!text.trim()) throw ValidationError.of('note', 'متن یادداشت را بنویسید.');
    const p = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    await enqueueCommand({ clinicId, type: 'doctor.note', idempotencyKey: `note:${user.id}:${clientKey}`.slice(0, 120), actor: { kind: 'staff', userId: user.id, staffId: user.clinic!.staffId }, payload: { patient_id: patientId, text: text.trim() } });
    return { queued: true };
}
