/**
 * Pieces every patient message shares: who receives it, how a visit time is written and the
 * signed link to the visit.
 *
 * Rules it guarantees: a message goes to the patient's own mobile, else to the first guardian's;
 * times are written in the clinic's time zone with Persian digits.
 * Never: write more than the patient's first name into a message.
 */
import { db, type Conn } from '../../db/index.js';
import { signLink } from '../../lib/crypto.js';
import { patientLink } from '../portal/patientLinks.js';
import { hhmm, jalaliLabel, localDate, localMinutes, weekday } from '../../lib/time.js';

const WEEKDAYS = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'شنبه'];

/** Latin digits to Persian ones, for message text. */
export const persianDigits = (s: string) => s.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

/** "سه‌شنبه ۲ آذر ۱۴۰۵ ساعت ۱۰:۳۰" in the clinic's time zone. */
export function visitTimeLabel(startsAt: Date): string {
    const day = localDate(startsAt);
    return persianDigits(`${WEEKDAYS[weekday(day)]} ${jalaliLabel(day)} ساعت ${hhmm(localMinutes(startsAt))}`);
}

/**
 * Where a message for this patient goes: their own mobile, else the primary companion's among those who
 * receive messages (decisions/0200), else the first such companion's; null when none is on file.
 */
export async function recipientOf(patientId: number, conn: Conn = db()): Promise<string | null> {
    const p = await conn.selectFrom('patients').select('mobile').where('id', '=', patientId).executeTakeFirstOrThrow();
    if (p.mobile) return p.mobile;
    const g = await conn.selectFrom('guardians').select('mobile').where('patient_id', '=', patientId).where('receives_messages', '=', 1).orderBy('is_primary', 'desc').orderBy('id').executeTakeFirst();
    return g?.mobile ?? null;
}

/**
 * A visit's signed token: <appointment id>.<start, unix seconds>.<signature>. The start is part of it
 * so that moving the visit retires every link sent for the old time (reminders.ts checks it).
 */
export function reminderToken(appointmentId: number, startsAt: Date): string {
    const data = `${appointmentId}.${Math.floor(startsAt.getTime() / 1000)}`;
    return `${data}.${signLink(data)}`;
}

/** The link a visit's messages carry: the clinic's /r/<token>, or the app's once the switch is on (decisions/0033). */
export function reminderLink(clinicId: number, appointmentId: number, startsAt: Date): string {
    return patientLink('r', clinicId, reminderToken(appointmentId, startsAt));
}
