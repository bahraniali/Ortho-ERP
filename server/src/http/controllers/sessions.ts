/**
 * Clinical sessions (phase 2.1, decisions/0057): open a visit's session for a treatment, see it, write
 * its actions, sign it and amend it (decisions/0061). Every rule lives in domain/clinical/sessions.ts.
 */
import { sessionAdviceView } from '../../domain/clinical/visitAdvice.js';
import type { Request, Response } from 'express';
import { listItems } from '../../domain/inventory/items.js';
import { LINE_SOURCES, sessionExtras, sessionPlan } from '../../domain/inventory/usage.js';
import { addAction, addActions, amendSession, openSession, previousSession, removeAction, sessionView, signSession } from '../../domain/clinical/sessions.js';
import { db } from '../../db/index.js';
import { instanceView } from '../../domain/bpms/engine.js';
import { policy } from '../../domain/policies/policies.js';
import { JAWS } from '../../domain/clinical/catalogue.js';
import { mouthState, sessionAids } from '../../domain/clinical/defaults.js';
import { treatmentTemplates } from '../../domain/clinical/treatmentTemplates.js';
import { actionOffer, generalVisitGroups, isGeneralVisit, offeredActions } from '../../domain/services/ownActions.js';
import { back, flash, redirect, render } from '../inertia.js';
import { continueFromSession, continueOptions } from '../../domain/treatments/continueSession.js';
import { route } from '../routeTable.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/** POST /visits/:visit/session: open (or make) the visit's session for `treatment_id`, then show it. */
export async function open(req: Request, res: Response) {
    const t = body(req).treatment_id;
    const id = await openSession(req.user(), idParam(req, 'visit'), t === undefined || t === null || t === '' ? null : Number(t));
    redirect(req, res, route('sessions.show', id));
}

/**
 * GET /sessions/:session: the session's page with the actions on offer (the treatment's own, this visit's open
 * ones first and the rest under «کارهای دیگر», decisions/0288) and their four-layer defaults, what is in the mouth now, the previous
 * session and its treatment's templates (decisions/0227; audited `patient.viewed`). At a general visit, the patient's
 * other active treatments' actions in groups (`action_groups`, decisions/0296).
 */
export async function show(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const session = await sessionView(req.user(), idParam(req, 'session'));
    const state = await mouthState(clinicId, session.patient.id, session.treatment?.id ?? null);
    const own = await treatmentTemplates(db(), clinicId, session.treatment?.id ?? null);
    const offered = await actionOffer(db(), clinicId, own.actions, session.visit.type);
    // A general visit (an emergency…) offers the patient's other active treatments' actions too (decisions/0296).
    const type = session.visit.type ? await db().selectFrom('appointment_types').select('service_id').where('clinic_id', '=', clinicId).where('code', '=', session.visit.type).executeTakeFirst() : undefined;
    const general = isGeneralVisit(own.actions, session.visit.type, type?.service_id);
    await render(req, res, 'Sessions/Show', {
        session,
        actions: offered.open,
        other_actions: offered.closed,
        action_groups: general ? await generalVisitGroups(db(), clinicId, session.patient.id, session.treatment?.id ?? null, offeredActions(offered)) : [],
        mouth: state,
        previous: await previousSession(clinicId, session.id),
        ...(await sessionAids(clinicId, session.clinician_id, state, { patientId: session.patient.id, treatmentId: session.treatment?.id ?? null, visit: session.visit.type })),
        jaws: JAWS,
        can_sign: req.user().can('clinical.sign'),
        usage: await sessionUsage(req, session.id),
        // The microphone beside the notes, when the clinic chose it (decisions/0121).
        dictation: (await policy(clinicId, 'clinical.voice_dictation')) === 'on',
        // «توصیه‌های بعد از ویزیت» (decisions/0289): proposed by the visit, sent with the signature.
        advice: await sessionAdviceView(clinicId, session.id),
        // «نوبت بعدی» once signed (decisions/0299): the treatment's next visit to book, right where the session ends.
        // «ادامه با درمان دیگر» (decisions/0313): for the doctor, at a session of a treatment.
        continue_with: session.treatment ? await continueOptions(req.user(), session.patient.id, session.treatment.id) : null,
        next_booking: session.status === 'signed' && session.treatment && req.user().can('appointments.manage') ? await nextBooking(req, session.treatment.id) : null,
    });
}

/**
 * The treatment's next visit waiting for a booking once a session is signed (decisions/0299, review 2026-11-09:
 * «بعد از امضای جلسه، صفحهٔ جلسه نوبت بعدی را پیشنهاد نمی‌دهد»): its first open visit stage with no upcoming visit and
 * not held by the plan's order, with the visit types the booking sheet needs. Null when nothing waits. No side effects.
 */
async function nextBooking(req: Request, treatmentId: number) {
    const clinicId = clinicOf(req);
    const inst = await db().selectFrom('process_instances').select('id').where('clinic_id', '=', clinicId).where('treatment_id', '=', treatmentId).where('status', '=', 'active').orderBy('id', 'desc').executeTakeFirst();
    if (!inst) return null;
    const view = await instanceView(req.user(), inst.id);
    const visits = view.open.filter((s) => s.kind === 'appointment' && !s.plan_wait);
    if (!visits.length) return null;
    const booked = new Set((await db().selectFrom('appointments').select('stage_instance_id').where('clinic_id', '=', clinicId).where('status', 'in', ['held', 'pending_payment', 'confirmed', 'checked_in']).where('stage_instance_id', 'in', visits.map((s) => s.id)).execute()).map((a) => a.stage_instance_id));
    const stage = visits.find((s) => !booked.has(s.id));
    if (!stage) return null;
    const types = await db().selectFrom('appointment_types').select(['id', 'code', 'name', 'duration_min']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('sort').execute();
    return { stage: { id: stage.id, label: stage.label, type_id: types.find((t) => t.code === stage.appointment_type)?.id ?? null, window: stage.window }, types: types.map(({ code: _c, ...t }) => t) };
}

/**
 * What the session takes from stock (decisions/0096): the plan from its actions, its visit's kit and
 * the hand entries, and, for whoever may use stock, the items to add by hand. Empty while the clinic
 * has no items, so the card stays out of the way until the inventory is set up.
 */
async function sessionUsage(req: Request, sessionId: number) {
    const clinicId = clinicOf(req);
    const items = await listItems(clinicId);
    if (!items.length) return null;
    const canUse = req.user().can('inventory.use');
    return {
        plan: await sessionPlan(clinicId, sessionId),
        extras: (await sessionExtras(clinicId, sessionId)).map((e) => ({ id: e.id, name: e.name, qty: Number(e.qty), usage_unit: e.usage_unit, note: e.note })),
        items: canUse ? items.map((i) => ({ id: i.id, name: i.name, usage_unit: i.usage_unit })) : [],
        sources: LINE_SOURCES,
    };
}

/** POST /sessions/:session/actions: add an action to a draft session. */
export async function storeAction(req: Request, res: Response) {
    await addAction(req.user(), idParam(req, 'session'), body(req));
    back(req, res);
}

/** POST /sessions/:session/actions/batch: add a template's or the previous session's actions, all or none. */
export async function storeActions(req: Request, res: Response) {
    await addActions(req.user(), idParam(req, 'session'), body(req));
    back(req, res);
}

/** DELETE /actions/:action: hide an action of a draft session. */
export async function destroyAction(req: Request, res: Response) {
    await removeAction(req.user(), idParam(req, 'action'));
    back(req, res);
}

/** POST /sessions/:session/sign: the doctor's signature; it records the stage's outcome and moves the treatment on. */
export async function sign(req: Request, res: Response) {
    await signSession(req.user(), idParam(req, 'session'), body(req));
    back(req, res);
}

/**
 * POST /sessions/:session/continue: «ادامه با درمان دیگر» (decisions/0313): a row of the file for this doctor or a
 * colleague, or a referral out, from this session. Audited `treatment.continued`; see domain/treatments/referrals.ts.
 */
export async function continueWith(req: Request, res: Response) {
    const made = await continueFromSession(req.user(), idParam(req, 'session'), body(req));
    flash(req, { success: made.started ? 'درمان تازه شروع شد.' : made.rowId ? 'درمان تازه در پروندهٔ بیمار ثبت شد؛ پذیرش با بیمار هماهنگ می‌کند.' : 'ارجاع ثبت شد؛ پذیرش پیگیری می‌کند.' });
    back(req, res);
}

/** POST /sessions/:session/amend: reopen a signed session to correct it, with a reason; the signed text is kept. */
export async function amend(req: Request, res: Response) {
    await amendSession(req.user(), idParam(req, 'session'), body(req));
    back(req, res);
}
