/**
 * The calendar page and its actions: the day's schedule, free slots, booking, status changes with undo,
 * completing and moving a visit. The rules live in domain/scheduling; this file parses and renders.
 */
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { depositPlan, takeDeposit } from '../../domain/payments/consultDeposit.js';
import { canOverride } from '../../domain/policies/policies.js';
import { availability } from '../../domain/scheduling/availability.js';
import { bookAppointment, changeStatus, completeVisit, rescheduleAppointment } from '../../domain/scheduling/booking.js';
import { daySchedule, stagesToBook } from '../../domain/scheduling/calendar.js';
import { doctorsForType, stageDoctor } from '../../domain/scheduling/doctors.js';
import { visitsToMove } from '../../domain/scheduling/toMove.js';
import { undoStatusStep } from '../../domain/scheduling/undo.js';
import { ValidationError } from '../../lib/errors.js';
import { addDays, isIsoDate, localDate } from '../../lib/time.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { route } from '../routeTable.js';
import { body, clinicOf, queryInt, queryStr } from '../support.js';

export async function show(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const q = queryStr(req, 'day');
    const day = isIsoDate(q) ? q : localDate();
    const user = req.user();
    await render(req, res, 'Calendar', {
        ...(await daySchedule(clinicId, day)),
        today: localDate(),
        to_book: () => stagesToBook(clinicId, 30),
        // Visits a later leave, closure or change of hours left without their doctor (decisions/0196).
        to_move: () => visitsToMove(clinicId),
        resources: () => db().selectFrom('resources').select(['id', 'name', 'kind']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('sort').execute(),
        can_manage: user.can('appointments.manage'),
        can_override_capacity: await canOverride(user, 'capacity'),
        can_record_payment: user.can('payments.record'),
        can_override_payment: await canOverride(user, 'payment'),
    });
}

/** Free times for a type over a range (JSON, for the booking form). */
export async function slots(req: Request, res: Response) {
    const from = queryStr(req, 'from');
    if (!isIsoDate(from)) throw ValidationError.of('from', 'تاریخ معتبر نیست.');
    const to = isIsoDate(queryStr(req, 'to')) ? queryStr(req, 'to') : addDays(from, 6);
    const typeId = queryInt(req, 'type');
    res.json(await availability(clinicOf(req), typeId, from, to, { source: 'staff', clinicianId: queryInt(req, 'clinician') || null }));
}

/**
 * The doctors the booking sheet offers for a type (JSON, decisions/0194), and for a stage's visit
 * the treatment's doctor as the one picked first. Input: `type`, optional `stage`.
 */
export async function doctors(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const stage = queryInt(req, 'stage');
    const list = await doctorsForType(clinicId, queryInt(req, 'type'));
    const preferred = stage ? await stageDoctor(clinicId, stage) : null;
    res.json({ doctors: list, preferred: list.some((d) => d.id === preferred) ? preferred : null });
}

/**
 * POST /appointments — book a visit; for a consultation also its deposit as the desk chose (decisions/0308), checked
 * against the clinic's policy before the visit is placed and taken once it is. 422 as the booking's rules say.
 */
export async function store(req: Request, res: Response) {
    const deposit = await depositPlan(req.user(), body(req));
    const { id, duplicate, warnings } = await bookAppointment(req.user(), body(req));
    const took = deposit && !duplicate ? await takeDeposit(req.user(), id, deposit) : '';
    // A shortage of a non-critical item never stops the visit; reception sees it with the booking (decisions/0098).
    flash(req, { success: ['نوبت ثبت شد.', took, ...warnings].filter(Boolean).join(' ') });
    back(req, res);
}

/**
 * POST /appointments/:appointment/status — check in, no-show or cancel at once, with «برگرداندن» on the toast when the
 * move can be taken back (owner's decisions 2026-11-15; the step kept in the session, scheduling/undo.ts). 422 as
 * changeStatus says. Audited `appointment.status`.
 */
export async function status(req: Request, res: Response) {
    const b = body(req);
    const step = await changeStatus(req.user(), idParam(req, 'appointment'), String(b.status ?? ''), (b.reason as string | null) ?? null);
    if (step) req.session.appointmentUndo = step;
    else delete req.session.appointmentUndo;
    flash(req, { success: 'وضعیت نوبت ثبت شد.', ...(step ? { undo: { url: route('appointments.undo') } } : {}) });
    back(req, res);
}

/**
 * POST /appointments/undo — «برگرداندن» this person's last status change, kept in the session. 422 on `status` when
 * there is nothing to take back or it is too late (scheduling/undo.ts). Audited `appointment.status_undone`.
 */
export async function undo(req: Request, res: Response) {
    const step = req.session.appointmentUndo;
    if (!step) throw ValidationError.of('status', 'چیزی برای برگرداندن نیست.');
    await undoStatusStep(req.user(), step);
    delete req.session.appointmentUndo;
    flash(req, { success: 'برگردانده شد.' });
    back(req, res);
}

export async function complete(req: Request, res: Response) {
    const b = body(req);
    await completeVisit(req.user(), idParam(req, 'appointment'), { outcome: (b.outcome as string | null) ?? null, reason: (b.reason as string | null) ?? null });
    flash(req, { success: 'ویزیت انجام‌شده ثبت شد.' });
    back(req, res);
}

export async function move(req: Request, res: Response) {
    await rescheduleAppointment(req.user(), idParam(req, 'appointment'), body(req));
    flash(req, { success: 'نوبت جابه‌جا شد.' });
    back(req, res);
}

/** The outcomes the clinician can pick when the visit belongs to a treatment stage (JSON); none while a written session waits for its signature. */
export async function outcomes(req: Request, res: Response) {
    const { versionGraph } = await import('../../domain/bpms/engine.js');
    const { stageByKey } = await import('../../domain/bpms/graph.js');
    const a = await db().selectFrom('appointments').select(['stage_instance_id']).where('id', '=', idParam(req, 'appointment')).where('clinic_id', '=', clinicOf(req)).executeTakeFirstOrThrow();
    if (!a.stage_instance_id) return void res.json([]);
    const si = await db().selectFrom('stage_instances as s').innerJoin('process_instances as i', 'i.id', 's.instance_id').select(['s.stage_key', 's.status', 'i.process_version_id']).where('s.id', '=', a.stage_instance_id).executeTakeFirstOrThrow();
    if (si.status !== 'active') return void res.json([]);
    // A written session's signature records this outcome (decisions/0061); the desk is offered none.
    const { stageAwaitsSignature } = await import('../../domain/clinical/sessions.js');
    if (await stageAwaitsSignature(db(), a.stage_instance_id)) return void res.json([]);
    const stage = stageByKey(await versionGraph(si.process_version_id), si.stage_key);
    res.json(stage?.outcomes.map((o) => ({ key: o.key, label: o.label })) ?? []);
}
