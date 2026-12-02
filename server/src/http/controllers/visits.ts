/**
 * «امروز» and the visits behind it (phase 1, decisions/0049): who is expected, who is in the clinic
 * and who has left, plus walk-ins and emergencies. Every rule lives in domain/visits/visits.ts.
 */
import type { Request, Response } from 'express';
import { daySchedule } from '../../domain/scheduling/calendar.js';
import { checkOut, nextBooking } from '../../domain/visits/checkout.js';
import { prepList } from '../../domain/visits/prep.js';
import { dayKnowledge } from '../../domain/knowledge/atWork.js';
import { activeTreatmentsOf, visitSessions, type TreatmentChoice } from '../../domain/clinical/sessions.js';
import { callDoctor, doctorQueue, finishCall, startCall, withdrawCall } from '../../domain/visits/queue.js';
import { seatVisit, unitStates, unseatVisit } from '../../domain/visits/units.js';
import { dayStamp, dayVisits, endVisit, startWalkIn } from '../../domain/visits/visits.js';
import { addDays, isIsoDate, localDate } from '../../lib/time.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';

/** GET /today: today's appointments still to arrive, today's visits and who sits on each unit. */
export async function today(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const day = localDate();
    const user = req.user();
    const { appointments, clinicians } = await daySchedule(clinicId, day);
    const visits = await dayVisits(clinicId, day);
    await render(req, res, 'Today', {
        day,
        expected: appointments.filter((a) => a.status === 'confirmed' || a.status === 'pending_payment'),
        visits,
        clinical: user.can('clinical.draft') ? await clinicalChoices(clinicId, visits) : {},
        units: await unitStates(clinicId),
        queue: await doctorQueue(clinicId),
        me: { staff_id: user.clinic!.staffId, is_clinician: user.clinic!.isClinician, can_see_patients: user.can('stages.work') },
        clinicians: clinicians.map((c) => ({ id: c.id, name: c.name })),
        can_manage: user.can('appointments.manage'),
        can_seat: user.can('visits.seat'),
        stamp: await dayStamp(clinicId, day),
    });
}

/**
 * For each open visit: the patient's active treatments and the sessions already opened, so «امروز»
 * offers one «جلسه» button per treatment (decisions/0057).
 */
async function clinicalChoices(clinicId: number, visits: Awaited<ReturnType<typeof dayVisits>>) {
    const open = visits.filter((v) => v.status === 'open');
    const [sessions, treatments] = await Promise.all([visitSessions(clinicId, open.map((v) => v.id)), activeTreatmentsOf(clinicId, open.map((v) => v.patient.id))]);
    const out: Record<number, { treatments: TreatmentChoice[]; sessions: Array<{ id: number; treatment_id: number | null; status: string }> }> = {};
    for (const v of open) out[v.id] = { treatments: treatments.get(v.patient.id) ?? [], sessions: sessions.get(v.id) ?? [] };
    return out;
}

/** GET /today/stamp.json: today's fingerprint; the board reloads when it changes (decisions/0051). */
export async function stamp(req: Request, res: Response) {
    res.json({ stamp: await dayStamp(clinicOf(req), localDate()) });
}

/** POST /visits: a walk-in or an emergency (audited `visit.started`). */
export async function store(req: Request, res: Response) {
    await startWalkIn(req.user(), body(req));
    flash(req, { success: 'بیمار وارد مطب شد.' });
    back(req, res);
}

/** POST /visits/:visit/end: close a walk-in or emergency, done or cancelled (audited `visit.ended`). */
export async function end(req: Request, res: Response) {
    const b = body(req);
    await endVisit(req.user(), idParam(req, 'visit'), { cancel: b.cancel === true || b.cancel === '1', reason: (b.reason as string | null) ?? null });
    flash(req, { success: 'ویزیت بسته شد.' });
    back(req, res);
}

/** POST /visits/:visit/seat: seat the visit on a unit, or move it there (decisions/0050). */
export async function seat(req: Request, res: Response) {
    await seatVisit(req.user(), idParam(req, 'visit'), body(req).resource_id);
    back(req, res);
}

/** POST /visits/:visit/unseat: free the visit's unit; the patient waits again. */
export async function unseat(req: Request, res: Response) {
    await unseatVisit(req.user(), idParam(req, 'visit'));
    back(req, res);
}

/** POST /visits/:visit/call: call the doctor to a seated visit (decisions/0052). */
export async function call(req: Request, res: Response) {
    await callDoctor(req.user(), idParam(req, 'visit'), body(req));
    flash(req, { success: 'پزشک صدا زده شد.' });
    back(req, res);
}

/** POST /calls/:call/start: a doctor takes the call. */
export async function startDoctor(req: Request, res: Response) {
    await startCall(req.user(), idParam(req, 'call'));
    back(req, res);
}

/** POST /calls/:call/finish: the doctor is done; the patient stays on the unit. */
export async function finishDoctor(req: Request, res: Response) {
    await finishCall(req.user(), idParam(req, 'call'));
    back(req, res);
}

/** POST /calls/:call/withdraw: take back a call made by mistake. */
export async function withdraw(req: Request, res: Response) {
    await withdrawCall(req.user(), idParam(req, 'call'));
    back(req, res);
}

/** POST /visits/:visit/checkout: the patient leaves (decisions/0053). */
export async function checkout(req: Request, res: Response) {
    const b = body(req);
    await checkOut(req.user(), idParam(req, 'visit'), { outcome: (b.outcome as string | null) ?? null, reason: (b.reason as string | null) ?? null });
    flash(req, { success: 'بیمار از مطب رفت.' });
    back(req, res);
}

/** GET /visits/:visit/next.json: the next stage to book and three times to offer (JSON). */
export async function next(req: Request, res: Response) {
    res.json(await nextBooking(clinicOf(req), idParam(req, 'visit')));
}

/** GET /prep?day=: the preparation list for a day, tomorrow by default (decisions/0055), with the day's doctors' «دانشنامه» cards and each treatment's notes the person may read (decisions/0340). Read only. */
export async function prep(req: Request, res: Response) {
    const q = queryStr(req, 'day');
    const tomorrow = addDays(localDate(), 1);
    const day = isIsoDate(q) ? q : tomorrow;
    const list = await prepList(clinicOf(req), day);
    await render(req, res, 'Prep', { day, today: localDate(), tomorrow, ...list, knowledge: await dayKnowledge(req.user(), list.visits) });
}
