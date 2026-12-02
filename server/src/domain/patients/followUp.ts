/**
 * «پیگیری بیماران» (phase 9.2, decisions/0107): patients in treatment who have dropped out of the
 * schedule, and the message after a missed visit.
 *
 * Rules it guarantees:
 * - a patient is in the list only while a treatment of theirs is active and no visit of theirs is
 *   booked ahead (held, waiting for payment, confirmed, or checked in);
 * - the days count from the last visit that happened (completed), else from the treatment's start;
 *   «عقب‌افتاده» from the clinic's behind_days, «گم‌شده» from lost_days (policy `followup.behind`);
 * - the worker asks a behind patient once per gap to book (`patient.behind`, key
 *   `behind:<patient>:<last day>`) and, once that gap makes them lost, gives reception (the clinic's
 *   `patient_lost` setting) one call task per gap (`lost:<patient>:<last day>`, decisions/0300: work, not
 *   news); the task closes by itself when a visit is booked, or with the call's result; a new visit starts a
 *   new gap, so the next drop-out is a new task;
 * - a missed visit (no-show) sends the patient the address to book again (`appointment.no_show`).
 * Never: book, cancel or change a visit; the list only reads.
 */
import { db, sql, type Conn } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { daysBetween, jalaliLabel, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { notificationRule, notify, reachedPatient } from '../notifications/notify.js';
import { eventTaskSetting } from '../tasks/eventTasks.js';
import { closeTasks, createTask } from '../tasks/tasks.js';
import { policy } from '../policies/policies.js';
import { portalAddress } from '../portal/patientLinks.js';

/** A visit still ahead of the patient: they are on the schedule. */
export const BOOKED = ['held', 'pending_payment', 'confirmed', 'checked_in'] as const;

export type FollowUpKind = 'behind' | 'lost';

/** One patient who dropped out, as «پیگیری بیماران» shows them. */
export interface BehindPatient {
    patient_id: number;
    name: string;
    first_name: string;
    mobile: string | null;
    treatment: string;
    last_visit: IsoDate | null;
    /** The day the gap counts from: the last visit, else the treatment's start. */
    since: IsoDate;
    days: number;
    kind: FollowUpKind;
    no_shows: number;
}

/**
 * Every patient of the clinic in treatment with nothing booked and a gap of at least behind_days,
 * longest gap first. `today` is the clinic's day (Tehran).
 */
export async function behindPatients(clinicId: number, today: IsoDate = localDate(), conn: Conn = db()): Promise<BehindPatient[]> {
    const { behind_days, lost_days } = await policy(clinicId, 'followup.behind', {}, conn);
    const rows = await conn
        .selectFrom('patient_treatments as t')
        .innerJoin('patients as p', 'p.id', 't.patient_id')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['p.id', 'p.first_name', 'p.last_name', 'p.mobile', 's.name as treatment', 't.started_at'])
        .select((eb) => [
            eb.selectFrom('appointments as a').select(sql<string>`MAX(a.day)`.as('d')).whereRef('a.patient_id', '=', 'p.id').where('a.status', '=', 'completed').as('last_visit'),
            eb.selectFrom('appointments as a').select(sql<number>`COUNT(*)`.as('n')).whereRef('a.patient_id', '=', 'p.id').where('a.status', '=', 'no_show').as('no_shows'),
        ])
        .where('t.clinic_id', '=', clinicId)
        .where('t.status', '=', 'active')
        .where((eb) => eb.not(eb.exists(eb.selectFrom('appointments as a').select('a.id').whereRef('a.patient_id', '=', 'p.id').where('a.status', 'in', [...BOOKED]).where('a.day', '>=', today))))
        .orderBy('t.id')
        .execute();
    const seen = new Set<number>();
    const out: BehindPatient[] = [];
    for (const r of rows) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        const last = r.last_visit ? (String(r.last_visit).slice(0, 10) as IsoDate) : null;
        const since = last ?? localDate(r.started_at ?? new Date());
        const days = daysBetween(since, today);
        if (days < behind_days) continue;
        out.push({ patient_id: r.id, name: `${r.first_name} ${r.last_name}`.trim(), first_name: r.first_name, mobile: r.mobile, treatment: r.treatment, last_visit: last, since, days, kind: days >= lost_days ? 'lost' : 'behind', no_shows: Number(r.no_shows ?? 0) });
    }
    return out.sort((a, b) => b.days - a.days);
}

/** The clinic's phone for the messages, empty when none is on file. */
async function clinicPhone(conn: Conn, clinicId: number): Promise<string> {
    const c = await conn.selectFrom('clinics').select('phone').where('id', '=', clinicId).executeTakeFirstOrThrow();
    return c.phone ?? '';
}

const bookWords = async (conn: Conn, clinicId: number, p: { first_name: string; name: string }) => ({ first_name: p.first_name, name: p.name, link: portalAddress(), phone: await clinicPhone(conn, clinicId) });

/**
 * The worker's step for one clinic: ask behind patients to book, and give the newly lost a call task.
 * Result: notification rows and tasks written. Side effects: notifications, tasks.
 */
export async function notifyBehind(clinicId: number, today: IsoDate = localDate()): Promise<number> {
    const [askRule, lost] = await Promise.all([notificationRule(clinicId, 'patient.behind'), eventTaskSetting(clinicId, 'patient_lost')]);
    const behind = await behindPatients(clinicId, today);
    let made = 0;
    if (askRule.enabled) {
        for (const p of behind) {
            if (p.kind === 'behind') made += await notify({ clinicId, event: 'patient.behind', patientId: p.patient_id, words: await bookWords(db(), clinicId, p), url: `/patients/${p.patient_id}`, key: `behind:${p.patient_id}:${p.since}` });
        }
    }
    if (lost.enabled) made += await syncLostTasks(clinicId, behind.filter((p) => p.kind === 'lost'), lost.role, today);
    return made;
}

/** The reference of a lost patient's call task, one per gap. */
const lostRef = (p: { patient_id: number; since: IsoDate }) => `lost:${p.patient_id}:${p.since}`;

/**
 * One call task per lost patient and gap, for `role`; a gap that already had its task (open or closed) gets no
 * second one, and an open task whose patient is no longer lost (a visit was booked) closes, done by nobody.
 * Result: tasks made.
 */
async function syncLostTasks(clinicId: number, lost: BehindPatient[], role: string | null, today: IsoDate): Promise<number> {
    const known = await db().selectFrom('tasks').select(['source_ref', 'status']).where('clinic_id', '=', clinicId).where('source_ref', 'like', 'lost:%').execute();
    const seen = new Set(known.map((k) => k.source_ref));
    const wanted = new Set(lost.map(lostRef));
    let made = 0;
    for (const p of lost) {
        if (seen.has(lostRef(p))) continue;
        await createTask({
            clinicId,
            kind: 'front',
            category: 'call',
            title: `تماس با ${p.name}: ${p.days.toLocaleString('fa-IR')} روز بی‌نوبت`,
            body: `آخرین ویزیت ${jalaliLabel(p.since)}، ${p.treatment}. بپرسید چرا نیامده و نوبت بدهید.`,
            patientId: p.patient_id,
            role,
            dueAt: zonedInstant(today, 20 * 60),
            source: 'data',
            sourceRef: lostRef(p),
            link: `/patients/${p.patient_id}`,
        });
        made++;
    }
    for (const k of known) if (k.status === 'open' && k.source_ref && !wanted.has(k.source_ref)) await closeTasks(db(), { clinicId, sourceRef: k.source_ref, doneBy: null });
    return made;
}

/**
 * «یادآوری نوبت‌گیری» pressed on the list: ask this patient to book now, once a day. Result: whether
 * the message or the app reached them. Side effects: notification `patient.behind`, audit
 * `followup.reminded`. Throws 404 for another clinic's patient.
 */
export async function remindToBook(user: AuthUser, patientId: number): Promise<boolean> {
    const clinicId = user.clinic!.clinicId;
    const p = await db().selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    const key = `behind:${patientId}:manual:${localDate()}`;
    await notify({ clinicId, event: 'patient.behind', patientId, words: await bookWords(db(), clinicId, { first_name: p.first_name, name: `${p.first_name} ${p.last_name}`.trim() }), url: `/patients/${patientId}`, key });
    await audit('followup.reminded', { type: 'patient', id: patientId });
    return reachedPatient(db(), clinicId, patientId, key);
}

/** After a no-show, in its transaction: the patient gets the address to book again. */
export async function tellOfMissedVisit(conn: Conn, a: { id: number; clinic_id: number; patient_id: number; day: IsoDate | string }): Promise<void> {
    const p = await conn.selectFrom('patients').select(['first_name', 'last_name']).where('id', '=', a.patient_id).executeTakeFirstOrThrow();
    const words = { ...(await bookWords(conn, a.clinic_id, { first_name: p.first_name, name: `${p.first_name} ${p.last_name}`.trim() })), day: jalaliLabel(String(a.day).slice(0, 10) as IsoDate) };
    await notify({ clinicId: a.clinic_id, event: 'appointment.no_show', patientId: a.patient_id, words, url: `/patients/${a.patient_id}`, key: `no_show:${a.id}` }, conn);
}
