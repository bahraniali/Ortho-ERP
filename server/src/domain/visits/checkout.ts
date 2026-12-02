/**
 * Check-out (phase 1.5, decisions/0053): the patient leaves, and reception books the next visit on the
 * spot from three suggested times inside the next stage's window.
 *
 * Guarantees:
 * - leaving is apart from finishing the stage (decisions/0057): an outcome closes the stage only in
 *   the hands of someone who may work it (told so in words); without one the stage stays open for the
 *   doctor, with a task;
 * - one way out for every visit: an appointment's visit leaves through the appointment («انجام شد»,
 *   or unrecorded, decisions/0056), a walk-in or emergency is closed as done;
 * - suggestions are only times the booking rules would accept now (the same slot engine as the
 *   calendar), on three different days, the visit's doctor first;
 * - nothing is booked here: the desk books one of the times through the normal booking, which checks
 *   everything again.
 * Never: suggest for another clinic's patient, or book without the desk's tap.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { mayWorkOn, versionGraph } from '../bpms/engine.js';
import { stageByKey } from '../bpms/graph.js';
import { addDays, daysBetween, localDate, type IsoDate } from '../../lib/time.js';
import type { AuthUser } from '../identity/users.js';
import { completeVisit, suggest } from '../scheduling/booking.js';
import { stagesToBook } from '../scheduling/calendar.js';
import { leaveUnsigned } from './unsigned.js';
import { endVisit } from './visits.js';

/** How far ahead to look when the next stage has no window (a first visit, a consultation). */
const OPEN_WINDOW_DAYS = 30;
/** Suggestions offered at the desk: three is enough to choose from on a phone (the alpha plan). */
const SUGGESTIONS = 3;

/** The next booking a leaving patient needs, with times to offer; `stage` is null when nothing is due. */
export interface NextBooking {
    patient: { id: number; name: string };
    stage: { stage_instance_id: number; label: string; type_id: number; type_name: string | null; window: { from: string; to: string | null } | null } | null;
    suggestions: Array<{ day: IsoDate; start: string; clinician_id: number | null }>;
}

/**
 * The patient leaves. The end of the visit is apart from the end of its treatment stage
 * (decisions/0057): with an outcome, whoever may work the stage (usually the doctor) closes it as
 * well; without one, the visit closes, the stage stays open and the doctor gets a task to record it
 * (decisions/0056). Inputs: the visit id, the outcome (optional) and a reason (a stage's outcome that
 * needs one, or why the patient left unrecorded). Throws HttpError 404 (not this clinic's visit),
 * ValidationError 'visit' (an outcome from someone who may not close the stage, a closed visit), and
 * whatever completeVisit, endVisit or leaveUnsigned throw. Side effects: theirs (audit, the next stage,
 * the doctor's task); the unit is freed and an open doctor call withdrawn.
 */
export async function checkOut(user: AuthUser, visitId: number, input: { outcome?: string | null; reason?: string | null }): Promise<void> {
    const v = await visitOf(user.clinic!.clinicId, visitId);
    if (!v.appointment_id) return endVisit(user, v.id, {});
    if (!(await stageOpen(v.appointment_id))) return completeVisit(user, v.appointment_id, {});
    if (!input.outcome) return leaveUnsigned(user, v.id, { reason: input.reason });
    await assertMayCloseStage(user, v.appointment_id);
    await completeVisit(user, v.appointment_id, input);
}

async function stageOpen(appointmentId: number): Promise<boolean> {
    const row = await db()
        .selectFrom('appointments as a')
        .innerJoin('stage_instances as s', 's.id', 'a.stage_instance_id')
        .select('s.status')
        .where('a.id', '=', appointmentId)
        .executeTakeFirst();
    return row?.status === 'active';
}

/**
 * A stage's outcome is the role's the process names (usually the doctor's). Say so in words rather
 * than the engine's bare 403, and point to leaving without an outcome (decisions/0057).
 */
async function assertMayCloseStage(user: AuthUser, appointmentId: number): Promise<void> {
    const row = await db()
        .selectFrom('appointments as a')
        .innerJoin('stage_instances as s', 's.id', 'a.stage_instance_id')
        .innerJoin('process_instances as i', 'i.id', 's.instance_id')
        .select(['s.stage_key', 's.status', 'i.process_version_id'])
        .where('a.id', '=', appointmentId)
        .executeTakeFirst();
    if (!row || row.status !== 'active') return;
    const stage = stageByKey(await versionGraph(row.process_version_id), row.stage_key);
    if (stage && !mayWorkOn(user, stage)) throw ValidationError.of('visit', 'نتیجهٔ این مرحله را پزشک ثبت می‌کند؛ بدون انتخاب نتیجه «خروج بیمار» را بزنید تا برای پزشک کار ساخته شود.');
}

/**
 * What to book next for the visit's patient: their first active stage still without an appointment,
 * and up to three free times on different days inside its window (from tomorrow), the visit's doctor
 * first. No side effects.
 */
export async function nextBooking(clinicId: number, visitId: number): Promise<NextBooking> {
    const v = await visitOf(clinicId, visitId);
    const patient = await db().selectFrom('patients').select(['id', 'first_name', 'last_name']).where('id', '=', v.patient_id).executeTakeFirstOrThrow();
    const out: NextBooking = { patient: { id: patient.id, name: `${patient.first_name} ${patient.last_name}`.trim() }, stage: null, suggestions: [] };
    const due = (await stagesToBook(clinicId, 5, { patientIds: [v.patient_id] })).find((s) => s.type_id);
    if (!due || !due.type_id) return out;
    out.stage = { stage_instance_id: due.stage_instance_id, label: due.label, type_id: due.type_id, type_name: due.type_name, window: due.window };
    // The next visit is never today: the patient is leaving now.
    const tomorrow = addDays(localDate(), 1);
    const from = due.window?.from && due.window.from > tomorrow ? due.window.from : tomorrow;
    const to = due.window?.to && due.window.to >= from ? due.window.to : addDays(from, OPEN_WINDOW_DAYS);
    const days = daysBetween(from, to) + 1;
    const pick = async (clinicianId: number | null) => onePerDay(await suggest(clinicId, due.type_id!, from, days, { clinicianId, limit: 60 }));
    // The patient's own doctor first; any doctor when theirs has no time in the window.
    out.suggestions = v.clinician_id ? await pick(v.clinician_id) : [];
    if (out.suggestions.length < SUGGESTIONS) out.suggestions = await pick(null);
    return out;
}

/** The first time of each day, for the first three days that have one: choices the patient can tell apart. */
function onePerDay<T extends { day: string }>(slots: T[]): T[] {
    const out: T[] = [];
    for (const s of slots) if (!out.some((o) => o.day === s.day) && out.length < SUGGESTIONS) out.push(s);
    return out;
}

async function visitOf(clinicId: number, visitId: number) {
    const v = await db().selectFrom('visits').select(['id', 'patient_id', 'appointment_id', 'clinician_id']).where('id', '=', visitId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!v) throw new HttpError(404);
    return v;
}
