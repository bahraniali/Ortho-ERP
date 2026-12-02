/**
 * «فرم‌های مطب» (decisions/0331): the settings page where a clinic builds its forms, the record's buttons that send one
 * by link or open it at the desk (on the clinic's tablet), the desk's page for one copy (to fill, read and print) and
 * the patient's public page at /pf/<token>. Rules live in domain/forms/forms.ts.
 * Never: show an answer on the public page, or read a copy without its patient in the address.
 */
import type { Request, Response } from 'express';
import { clinicForms, fillAtDesk, fillByLink, linkView, patientFormView, saveClinicForm, sendPatientForm, startPatientForm } from '../../domain/forms/forms.js';
import { FORM_FIELD_TYPES, FORM_TYPES_WITH_OPTIONS } from '../../../../shared/forms.js';
import { back, flash, redirect, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

const tokenOf = (req: Request) => String(req.params.token);

/** GET /settings/forms — the clinic's forms with their questions and how many were filled. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Settings/Forms', { forms: await clinicForms(clinicOf(req)), types: FORM_FIELD_TYPES, with_options: FORM_TYPES_WITH_OPTIONS });
}

/** POST /settings/forms — a new form. Errors: 422. Audited. */
export async function store(req: Request, res: Response) {
    await saveClinicForm(req.user(), null, body(req));
    flash(req, { success: 'فرم ساخته شد.' });
    back(req, res);
}

/** PUT /settings/forms/:clinic_form — change a form or switch it off; filled copies keep their questions. Errors: 404, 422. Audited. */
export async function update(req: Request, res: Response) {
    await saveClinicForm(req.user(), idParam(req, 'clinic_form'), body(req));
    flash(req, { success: 'فرم ذخیره شد؛ از فرم بعدی که فرستاده شود به کار می‌رود.' });
    back(req, res);
}

/** POST /patients/:patient/forms/send — send a form's link (form_id). Flash: whether it reached the patient. Errors: 404, 422. Notifies; audited. */
export async function send(req: Request, res: Response) {
    const { reached } = await sendPatientForm(req.user(), idParam(req, 'patient'), body(req));
    flash(req, reached ? { success: 'لینک فرم برای بیمار فرستاده شد.' } : { success: 'لینک فرم ساخته شد. بیمار اپلیکیشن یا پیامک ندارد؛ لینک را از کارت «فرم‌ها» برایش بفرستید.' });
    back(req, res);
}

/** POST /patients/:patient/forms/start — open a new copy (form_id) to fill at the desk; goes to its page. Errors: 404, 422. Audited. */
export async function start(req: Request, res: Response) {
    const patientId = idParam(req, 'patient');
    const id = await startPatientForm(req.user(), patientId, body(req));
    redirect(req, res, `/patients/${patientId}/forms/${id}`);
}

/** GET /patients/:patient/forms/:patient_form — one copy: the fill page while open, the answers (printable) once filled. 404. Audits reading answers. */
export async function show(req: Request, res: Response) {
    await render(req, res, 'Patients/ClinicForm', { form: await patientFormView(req.user(), idParam(req, 'patient'), idParam(req, 'patient_form')) });
}

/** POST /patients/:patient/forms/:patient_form — the answers given on the clinic's tablet, once. Errors: 404, 422. Audited. */
export async function fill(req: Request, res: Response) {
    await fillAtDesk(req.user(), idParam(req, 'patient'), idParam(req, 'patient_form'), body(req));
    flash(req, { success: 'فرم ثبت شد.' });
    back(req, res);
}

/** GET /pf/:token — the patient's page: the questions, or the copy's state once filled or expired. 404 for a bad link. */
export async function publicShow(req: Request, res: Response) {
    await render(req, res, 'Portal/PatientForm', { token: tokenOf(req), ...(await linkView(tokenOf(req))) });
}

/** POST /pf/:token — the patient sends the answers, once. Errors: 404, 422. Notifies the desk; audited. */
export async function publicFill(req: Request, res: Response) {
    await fillByLink(tokenOf(req), body(req));
    redirect(req, res, `/pf/${tokenOf(req)}`);
}
