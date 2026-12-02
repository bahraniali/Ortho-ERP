/**
 * «فرم پیش‌پذیرش» (decisions/0106): the patient's page at /f/<token> (no sign-in; the signed link is
 * the permission for that one form) and the two buttons on the record's page. Rules live in
 * domain/patients/intake.ts. Never show a field of the record on the public page.
 */
import type { Request, Response } from 'express';
import { applyIntake, intakeUpload, intakeView, sendIntake, submitIntake } from '../../domain/patients/intake.js';
import { back, flash, redirect, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, queryStr } from '../support.js';

const tokenOf = (req: Request) => String(req.params.token);

/** GET /f/:token — the form, or its state once sent or expired. 404 for a bad link. */
export async function show(req: Request, res: Response) {
    await render(req, res, 'Portal/Intake', { token: tokenOf(req), ...(await intakeView(tokenOf(req))) });
}

/** POST /f/:token — the patient sends the form back, once. Notifies reception; audited. */
export async function submit(req: Request, res: Response) {
    await submitIntake(tokenOf(req), body(req));
    redirect(req, res, `/f/${tokenOf(req)}`);
}

/** POST /f/:token/documents?kind=&title= — one file (raw body) while the form is open. JSON { id }. */
export async function documentStore(req: Request, res: Response) {
    const id = await intakeUpload(tokenOf(req), { kind: queryStr(req, 'kind'), title: queryStr(req, 'title') || null }, req.body);
    res.json({ id });
}

/** POST /patients/:patient/intake — send a new form link. Flash: whether it reached the patient; the link shows on the page to give by hand. */
export async function send(req: Request, res: Response) {
    const { reached } = await sendIntake(req.user(), idParam(req, 'patient'));
    flash(req, reached ? { success: 'لینک فرم برای بیمار فرستاده شد.' } : { success: 'لینک فرم ساخته شد. بیمار اپلیکیشن یا پیامک ندارد؛ لینک را از کارت «فرم پیش‌پذیرش» برایش بفرستید.' });
    back(req, res);
}

/** POST /patients/:patient/intake/:intake_form/apply — «ثبت در پرونده». Audited. */
export async function apply(req: Request, res: Response) {
    await applyIntake(req.user(), idParam(req, 'patient'), idParam(req, 'intake_form'));
    flash(req, { success: 'فرم در پرونده ثبت شد. سابقهٔ پزشکی منتظر تأیید پزشک است.' });
    back(req, res);
}
