/**
 * The waitlist: reception's page (list, add, remove) and the page an offer's link opens
 * (/w/<token>, no sign-in: the signed link is the patient's permission for that one offer).
 * Rules live in domain/scheduling/waitlist.ts.
 */
import type { Request, Response } from 'express';
import { PRIORITIES, acceptOffer, addToWaitlist, declineOffer, markWaitlistBooked, offerClinicId, offerView, removeFromWaitlist, waitlistEntries } from '../../domain/scheduling/waitlist.js';
import { appLinkUrl, linksInApp } from '../../domain/portal/patientLinks.js';
import { policy } from '../../domain/policies/policies.js';
import { POLICIES } from '../../domain/policies/registry.js';
import { db } from '../../db/index.js';
import { away, back, flash, redirect, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

const tokenOf = (req: Request) => String(req.params.token);

/** GET /waitlist — open entries best first, with what the add form needs and the clinic's strategy. */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const [entries, types, clinicians, strategy] = await Promise.all([
        waitlistEntries(clinicId),
        db().selectFrom('appointment_types').select(['id', 'name', 'duration_min']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('sort').orderBy('name').execute(),
        db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).orderBy('u.name').execute(),
        policy(clinicId, 'waitlist.strategy'),
    ]);
    await render(req, res, 'Waitlist', { entries, types, clinicians, priorities: PRIORITIES, strategy: { ...strategy, label: POLICIES['waitlist.strategy'].options[strategy.mode] } });
}

/** POST /waitlist — reception adds a patient. 422 on a bad range, another clinic's patient or a duplicate. Audited. */
export async function store(req: Request, res: Response) {
    await addToWaitlist(req.user(), body(req));
    flash(req, { success: 'به فهرست انتظار اضافه شد.' });
    back(req, res);
}

/** DELETE /waitlist/:entry — take an entry off; an open offer to it is withdrawn. Audited. */
export async function destroy(req: Request, res: Response) {
    await removeFromWaitlist(clinicOf(req), idParam(req, 'entry'), req.user().id);
    flash(req, { success: 'از فهرست انتظار حذف شد.' });
    back(req, res);
}

/**
 * POST /waitlist/:entry/booked — after «نوبت بده» on the list booked the patient's visit, the entry ends as booked
 * (decisions/0321). Errors: 404; 422 on `entry` when no such visit exists. Audited `waitlist.booked`.
 */
export async function booked(req: Request, res: Response) {
    await markWaitlistBooked(clinicOf(req), idParam(req, 'entry'));
    flash(req, { success: 'نوبت ثبت شد و بیمار از فهرست انتظار بیرون آمد.' });
    back(req, res);
}

/**
 * GET /w/:token — the offered time and «قبول» / «نمی‌خواهم» while it stands. 404 for a bad link.
 * With PATIENT_LINKS_IN_APP on, a genuine link is sent on to the same token in the patient app
 * (decisions/0033).
 */
export async function offer(req: Request, res: Response) {
    if (linksInApp()) return away(req, res, appLinkUrl('w', await offerClinicId(tokenOf(req)), tokenOf(req)));
    await render(req, res, 'WaitlistOffer', { token: tokenOf(req), ...(await offerView(tokenOf(req))) });
}

/** POST /w/:token/accept — book (or move the held visit to) the offered time. 422 when it is gone. Audited. */
export async function accept(req: Request, res: Response) {
    await acceptOffer(tokenOf(req));
    flash(req, { success: 'نوبت برای شما ثبت شد.' });
    redirect(req, res, `/w/${tokenOf(req)}`);
}

/** POST /w/:token/decline — pass on this time and stay on the list. */
export async function decline(req: Request, res: Response) {
    await declineOffer(tokenOf(req));
    redirect(req, res, `/w/${tokenOf(req)}`);
}
