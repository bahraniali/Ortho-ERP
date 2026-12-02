/**
 * The «اپلیکیشن بیمار» screens and patient-page actions: the app patients list, attaching a patient to
 * the lab's app account with a plan, the plan, finishing, detaching, the card and «اتصال اپلیکیشن».
 * The rules live in domain/app (patients.ts, usage.ts, pairing.ts); the lab holds the app data.
 * Never: talk to the lab directly from here.
 */
import type { Request, RequestHandler, Response } from 'express';
import { appPatientCard, attachPatient, detachPatient, finishTreatment, listAppPatients, TREATMENT_LABELS, updatePlan } from '../../domain/app/patients.js';
import { appBilling, setDefaultAccess } from '../../domain/app/usage.js';
import { boolean } from '../support.js';
import { HttpError } from '../../lib/errors.js';
import { makePairCode } from '../../domain/app/pairing.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { requestModules } from '../requestClinic.js';
import { body, clinicOf } from '../support.js';

/** The «اپلیکیشن بیمار» module: every route 404s when the clinic's `app` module is off (or LAB_DRIVER=off). */
export const appModule: RequestHandler = (req, _res, next) => {
    if (!req.authUser?.clinic) return next(new HttpError(404));
    requestModules(req).then((modules) => next(modules.app ? undefined : new HttpError(404)), next);
};

export async function patients(req: Request, res: Response) {
    const user = req.user();
    const { patients, capacity } = await listAppPatients(user);
    await render(req, res, 'App/Patients', { patients, capacity, billing: await appBilling(clinicOf(req)), treatment_labels: TREATMENT_LABELS, clinic_id: clinicOf(req) });
}

/** PUT /app/default-access — body { on }: whether new patients get app access by default (settings.manage). Side effect: audit. */
export async function defaultAccess(req: Request, res: Response) {
    await setDefaultAccess(req.user(), boolean(body(req).on));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

export async function attach(req: Request, res: Response) {
    const r = await attachPatient(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: r.invited ? 'بیمار به اپلیکیشن متصل شد و پیامک دعوت برای او ارسال شد.' : 'بیمار به اپلیکیشن متصل شد؛ حساب قبلی او به این مطب وصل شد.' });
    back(req, res);
}

export async function plan(req: Request, res: Response) {
    await updatePlan(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'برنامه درمان در اپلیکیشن به‌روز شد.' });
    back(req, res);
}

export async function finish(req: Request, res: Response) {
    await finishTreatment(req.user(), idParam(req, 'patient'));
    flash(req, { success: 'پایان درمان ثبت شد؛ اپلیکیشن بیمار به حالت ریتینر می‌رود.' });
    back(req, res);
}

export async function detach(req: Request, res: Response) {
    await detachPatient(req.user(), idParam(req, 'patient'));
    flash(req, { success: 'اتصال بیمار به اپلیکیشن قطع شد. اطلاعات او در حساب شخصی‌اش می‌ماند.' });
    back(req, res);
}

/**
 * POST /patients/:patient/app/pair-code — «اتصال اپلیکیشن»: a fresh pairing code from the lab for the
 * patient's app account, with a QR code of its link (domain/app/pairing.ts). JSON for the patient
 * page's dialog. 404 when the patient is not linked; 503 when the lab cannot make one.
 * Side effect: audit `app.pair_code_made`.
 */
export async function pairCode(req: Request, res: Response) {
    res.json(await makePairCode(req.user(), idParam(req, 'patient')));
}

/** JSON for the card on the patient page. */
export async function card(req: Request, res: Response) {
    res.json(await appPatientCard(req.user(), idParam(req, 'patient')));
}
