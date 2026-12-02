/**
 * «پروفایل پزشک» (decisions/0218, owner's ask 2026-11-02): one doctor as the desk sees them — today and
 * the week ahead, the patients they treat, and the work still open on them.
 *
 * Rules it guarantees:
 * - a profile exists only for an active doctor (`is_clinician`) of the clinic; anyone else is 404;
 * - a doctor's patients are those with an active treatment whose clinician they are;
 * - open work is: sessions waiting for their signature, their letters waiting for an answer, letters
 *   sent to them not yet answered, and their open lab jobs;
 * - nearest free times are searched only for the visit types this doctor books most, up to 14 days;
 * - performance counts work, never money, so whoever may see it (`doctors.performance`) learns nothing
 *   about earnings (owner's plan 2026-11-02: reception sees performance, not money).
 * Never: read another clinic's people or patients; show money (the finance tab is earnings.ts's).
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { addDays, hhmm, localDate, dayRange, type IsoDate } from '../../lib/time.js';
import { awaitingSignature, doctorDay, type AwaitingSignature, type DoctorDayRow } from '../clinical/doctorDay.js';
import { upcomingBlocks } from '../clinic/setup.js';
import { OPEN_STATUSES, JOB_STATUSES, type JobStatus } from '../labwork/jobs.js';
import { LETTER_STATUSES, type LetterStatus } from '../letters/letters.js';
import { behindPatients } from '../patients/followUp.js';
import { patientFacts } from '../patients/list.js';
import { loadDay, loadType } from '../scheduling/availability.js';
import { SPECIALTIES, type Specialty } from '../scheduling/doctorProfiles.js';
import { daySlots } from '../scheduling/slots.js';
import { OCCUPYING } from '../scheduling/types.js';

/** Who the doctor is, as the profile's header shows them. */
export interface DoctorHeader { id: number; name: string; title: string | null; specialty: string | null; color: string | null }

/** How far ahead the nearest free time is looked for (decided by the development team under the owner's go 2026-11-02; to review). */
const FREE_SLOT_DAYS = 14;

/** The clinic's active doctor, or 404. No side effects. */
export async function doctorHeader(clinicId: number, staffId: number): Promise<DoctorHeader> {
    const d = await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name', 's.title', 's.specialty', 's.color']).where('s.id', '=', staffId).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).executeTakeFirst();
    if (!d) throw new HttpError(404);
    return { ...d, specialty: d.specialty ? SPECIALTIES[d.specialty as Specialty] ?? null : null };
}

/** «امروز و هفته»: today's patients, booked visits per day for a week, leave ahead and the nearest free times. */
export interface DoctorWeek {
    today: DoctorDayRow[];
    days: Array<{ day: IsoDate; booked: number }>;
    leave: Array<{ from_day: string; from: string; to_day: string; to: string; reason: string | null }>;
    free: Array<{ type: { id: number; name: string }; day: IsoDate; start: string } | { type: { id: number; name: string }; day: null; start: null }>;
}

/** The doctor's today and the week ahead. No side effects. */
export async function doctorWeek(clinicId: number, staffId: number): Promise<DoctorWeek> {
    const today = localDate();
    const until = addDays(today, 6);
    const [day, booked, blocks] = await Promise.all([
        doctorDay(clinicId, staffId, today),
        db().selectFrom('appointments').select(['day', (eb) => eb.fn.countAll<number>().as('n')]).where('clinic_id', '=', clinicId).where('clinician_id', '=', staffId).where('day', '>=', today).where('day', '<=', until).where('status', 'in', [...OCCUPYING]).groupBy('day').execute(),
        upcomingBlocks(clinicId),
    ]);
    const days = Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((d) => ({ day: d, booked: Number(booked.find((b) => String(b.day).slice(0, 10) === d)?.n ?? 0) }));
    const leave = blocks.filter((b) => b.owner_type === 'staff' && b.owner_id === staffId).slice(0, 10).map(({ from_day, from, to_day, to, reason }) => ({ from_day, from, to_day, to, reason }));
    return { today: day.rows, days, leave, free: await nearestFree(clinicId, staffId, today) };
}

/** The visit types this doctor books most in the last 90 days (else those they may take), up to three. */
async function usualTypes(clinicId: number, staffId: number, today: IsoDate): Promise<Array<{ id: number; name: string }>> {
    const used = await db().selectFrom('appointments as a').innerJoin('appointment_types as t', 't.id', 'a.appointment_type_id').select(['t.id', 't.name', (eb) => eb.fn.countAll<number>().as('n')]).where('a.clinic_id', '=', clinicId).where('a.clinician_id', '=', staffId).where('a.day', '>=', addDays(today, -90)).where('t.is_active', '=', 1).groupBy(['t.id', 't.name']).orderBy('n', 'desc').limit(3).execute();
    if (used.length) return used.map(({ id, name }) => ({ id, name }));
    const allowed = await db().selectFrom('clinician_types').select('appointment_type_id').where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).execute();
    let q = db().selectFrom('appointment_types').select(['id', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).where('needs_clinician', '=', 1);
    if (allowed.length) q = q.where('id', 'in', allowed.map((a) => a.appointment_type_id));
    return q.orderBy('id').limit(3).execute();
}

/** The first free start of each usual type with this doctor, within FREE_SLOT_DAYS. */
async function nearestFree(clinicId: number, staffId: number, today: IsoDate): Promise<DoctorWeek['free']> {
    const out: DoctorWeek['free'] = [];
    for (const t of await usualTypes(clinicId, staffId, today)) {
        const type = await loadType(clinicId, t.id);
        let found: { day: IsoDate; start: string } | null = null;
        for (let i = 0; i < FREE_SLOT_DAYS && !found; i++) {
            const day = addDays(today, i);
            const slot = daySlots(await loadDay(clinicId, type, day, { source: 'staff', clinicianId: staffId })).slots.find((s) => s.clinicianId === staffId || s.clinicianId === null);
            if (slot) found = { day, start: hhmm(slot.start) };
        }
        out.push(found ? { type: t, ...found } : { type: t, day: null, start: null });
    }
    return out;
}

/** One patient under this doctor's care, with the flags the desk filters by. */
export interface DoctorPatient { id: number; name: string; treatments: string[]; last_visit: string | null; next_visit: Date | null; balance: number; behind: boolean; lost: boolean }

/** «بیماران»: patients with an active treatment of this doctor, those behind or lost first. No side effects. */
export async function doctorPatients(clinicId: number, staffId: number): Promise<DoctorPatient[]> {
    const rows = await db()
        .selectFrom('patient_treatments as t')
        .innerJoin('patients as p', 'p.id', 't.patient_id')
        .innerJoin('services as s', 's.id', 't.service_id')
        .select(['p.id', 'p.first_name', 'p.last_name', 's.name as service'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.clinician_id', '=', staffId)
        .where('t.status', '=', 'active')
        .orderBy('p.last_name')
        .limit(500)
        .execute();
    const ids = [...new Set(rows.map((r) => r.id))];
    const [facts, behind] = await Promise.all([patientFacts(clinicId, ids), behindPatients(clinicId)]);
    const kindOf = new Map(behind.map((b) => [b.patient_id, b.kind]));
    return ids
        .map((id) => {
            const mine = rows.filter((r) => r.id === id);
            const f = facts.get(id)!;
            return { id, name: `${mine[0].first_name} ${mine[0].last_name}`.trim(), treatments: mine.map((r) => r.service), last_visit: f.last_visit, next_visit: f.next_visit, balance: f.balance, behind: kindOf.get(id) === 'behind', lost: kindOf.get(id) === 'lost' };
        })
        .sort((a, b) => Number(b.lost) - Number(a.lost) || Number(b.behind) - Number(a.behind) || a.name.localeCompare(b.name, 'fa'));
}

/** «کارهای باز»: what is still waiting on this doctor. */
export interface DoctorOpenWork {
    sessions: AwaitingSignature[];
    letters: Array<{ id: number; patient: { id: number; name: string }; subject: string; status: string; to_doctor: boolean; sent_at: Date | null }>;
    lab: Array<{ id: number; patient: { id: number; name: string }; title: string; status: string; due_on: string | null }>;
}

/** Letters still waiting for an answer: sent, seen or acknowledged, never answered or closed. */
const WAITING: LetterStatus[] = ['sent', 'opened', 'acknowledged'];

/** The doctor's open work. No side effects. */
export async function doctorOpenWork(clinicId: number, staffId: number): Promise<DoctorOpenWork> {
    const [sessions, letters, lab] = await Promise.all([
        awaitingSignature(clinicId, staffId),
        db()
            .selectFrom('letters as l')
            .innerJoin('patients as p', 'p.id', 'l.patient_id')
            .select(['l.id', 'l.subject', 'l.status', 'l.sent_at', 'l.recipient_staff_id', 'p.id as patient_id', 'p.first_name', 'p.last_name'])
            .where('l.clinic_id', '=', clinicId)
            .where('l.status', 'in', WAITING)
            .where('l.reply_kind', '<>', 'none')
            .where((eb) => eb.or([eb('l.clinician_id', '=', staffId), eb('l.recipient_staff_id', '=', staffId)]))
            .orderBy('l.sent_at')
            .limit(100)
            .execute(),
        db()
            .selectFrom('lab_jobs as j')
            .innerJoin('patients as p', 'p.id', 'j.patient_id')
            .select(['j.id', 'j.title', 'j.status', 'j.due_on', 'p.id as patient_id', 'p.first_name', 'p.last_name'])
            .where('j.clinic_id', '=', clinicId)
            .where('j.clinician_id', '=', staffId)
            .where('j.status', 'in', OPEN_STATUSES)
            .orderBy('j.due_on')
            .limit(100)
            .execute(),
    ]);
    const patient = (r: { patient_id: number; first_name: string; last_name: string }) => ({ id: r.patient_id, name: `${r.first_name} ${r.last_name}`.trim() });
    return {
        sessions,
        letters: letters.map((l) => ({ id: l.id, patient: patient(l), subject: l.subject, status: LETTER_STATUSES[l.status as LetterStatus] ?? l.status, to_doctor: l.recipient_staff_id === staffId, sent_at: l.sent_at ?? null })),
        lab: lab.map((j) => ({ id: j.id, patient: patient(j), title: j.title, status: JOB_STATUSES[j.status as JobStatus] ?? j.status, due_on: j.due_on ? String(j.due_on).slice(0, 10) : null })),
    };
}

/** «کارکرد»: what the doctor did in [from, to], counted, never priced. */
export interface DoctorPerformance {
    from: IsoDate;
    to: IsoDate;
    visits: { completed: number; no_show: number; cancelled: number };
    signed_sessions: number;
    treatments: { started: number; completed: number; stopped: number; by_service: Array<{ service: string; started: number }> };
}

/** The doctor's work in [from, to]. No side effects. */
export async function doctorPerformance(clinicId: number, staffId: number, from: IsoDate, to: IsoDate): Promise<DoctorPerformance> {
    const [start, end] = dayRange(from, to);
    const [visits, signed, started, ended] = await Promise.all([
        db().selectFrom('appointments').select(['status', (eb) => eb.fn.countAll<number>().as('n')]).where('clinic_id', '=', clinicId).where('clinician_id', '=', staffId).where('day', '>=', from).where('day', '<=', to).groupBy('status').execute(),
        db().selectFrom('clinical_sessions').select((eb) => eb.fn.countAll<number>().as('n')).where('clinic_id', '=', clinicId).where('clinician_id', '=', staffId).where('status', '=', 'signed').where('signed_at', '>=', start).where('signed_at', '<', end).executeTakeFirst(),
        db().selectFrom('patient_treatments as t').innerJoin('services as s', 's.id', 't.service_id').select(['s.name as service', (eb) => eb.fn.countAll<number>().as('n')]).where('t.clinic_id', '=', clinicId).where('t.clinician_id', '=', staffId).where('t.started_at', '>=', start).where('t.started_at', '<', end).groupBy('s.name').orderBy('n', 'desc').execute(),
        db().selectFrom('patient_treatments').select(['status', (eb) => eb.fn.countAll<number>().as('n')]).where('clinic_id', '=', clinicId).where('clinician_id', '=', staffId).where('status', 'in', ['completed', 'stopped']).where('ended_at', '>=', start).where('ended_at', '<', end).groupBy('status').execute(),
    ]);
    const count = (rows: Array<{ status: string; n: number }>, ...statuses: string[]) => rows.filter((r) => statuses.includes(r.status)).reduce((a, r) => a + Number(r.n), 0);
    const byService = started.map((r) => ({ service: r.service, started: Number(r.n) }));
    return {
        from,
        to,
        visits: { completed: count(visits, 'completed'), no_show: count(visits, 'no_show'), cancelled: count(visits, 'cancelled_by_patient', 'cancelled_by_clinic') },
        signed_sessions: Number(signed?.n ?? 0),
        treatments: { started: byService.reduce((a, r) => a + r.started, 0), completed: count(ended, 'completed'), stopped: count(ended, 'stopped'), by_service: byService },
    };
}
