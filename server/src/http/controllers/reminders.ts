/**
 * The page a reminder's link opens (/r/<token>, decisions/0008): no sign-in, the signed link is
 * the patient's permission for that one visit only. Rules live in domain/messaging/reminders.ts.
 */
import type { Request, Response } from 'express';
import { cancelFromReminder, confirmFromReminder, reminderClinicId, reminderView } from '../../domain/messaging/reminders.js';
import { appLinkUrl, linksInApp } from '../../domain/portal/patientLinks.js';
import { away, flash, redirect, render } from '../inertia.js';

const tokenOf = (req: Request) => String(req.params.token);

/**
 * GET /r/:token — the visit, its state, and «می‌آیم» / «لغو نوبت» when still possible. 404 for a bad
 * or stale link. With PATIENT_LINKS_IN_APP on, a genuine link is sent on to the same token in the
 * patient app (decisions/0033); the POST routes stay so a page open during the switch still works.
 */
export async function show(req: Request, res: Response) {
    if (linksInApp()) return away(req, res, appLinkUrl('r', await reminderClinicId(tokenOf(req)), tokenOf(req)));
    await render(req, res, 'Reminder', { token: tokenOf(req), ...(await reminderView(tokenOf(req))) });
}

/** POST /r/:token/confirm — the patient will come. Audited. */
export async function confirm(req: Request, res: Response) {
    await confirmFromReminder(tokenOf(req));
    redirect(req, res, `/r/${tokenOf(req)}`);
}

/** POST /r/:token/cancel — cancel under the clinic's rule, as the portal does (paid visits get a refund task). Audited. */
export async function cancel(req: Request, res: Response) {
    await cancelFromReminder(tokenOf(req));
    flash(req, { success: 'نوبت لغو شد.' });
    redirect(req, res, `/r/${tokenOf(req)}`);
}
