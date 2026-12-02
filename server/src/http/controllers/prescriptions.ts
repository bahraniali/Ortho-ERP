/**
 * «نسخهٔ دارو» (decisions/0334): the clinic's drug list in settings, and on the record the form's data and the issue.
 * Rules live in domain/prescriptions. Never: issue a prescription for someone who is not a doctor of the clinic.
 */
import type { Request, Response } from 'express';
import { addStarterDrugs, clinicDrugs, saveDrug } from '../../domain/prescriptions/drugs.js';
import { issuePrescription, prescriptionOptions } from '../../domain/prescriptions/prescriptions.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/** GET /settings/drugs — the clinic's drugs, switched-off ones too. */
export async function drugs(req: Request, res: Response) {
    await render(req, res, 'Settings/Drugs', { drugs: await clinicDrugs(clinicOf(req)) });
}

/** POST /settings/drugs — add a drug. Errors: 422. Audited. */
export async function drugStore(req: Request, res: Response) {
    await saveDrug(req.user(), null, body(req));
    flash(req, { success: 'دارو اضافه شد.' });
    back(req, res);
}

/** PUT /settings/drugs/:clinic_drug — change a drug or switch it off. Errors: 404, 422. Audited. */
export async function drugUpdate(req: Request, res: Response) {
    await saveDrug(req.user(), idParam(req, 'clinic_drug'), body(req));
    flash(req, { success: 'دارو ذخیره شد.' });
    back(req, res);
}

/** POST /settings/drugs/starter — add the starter drugs the clinic does not have. Audited. */
export async function drugStarter(req: Request, res: Response) {
    const added = await addStarterDrugs(req.user());
    flash(req, { success: added ? `${added.toLocaleString('fa-IR')} داروی رایج اضافه شد؛ دوز و مقدار هرکدام را بازبینی کنید.` : 'داروهای رایج از پیش در فهرست بودند.' });
    back(req, res);
}

/** GET /patients/:patient/prescriptions/new — JSON: the clinic's drugs, the patient's medical alerts, whether this person prescribes. 404. */
export async function options(req: Request, res: Response) {
    res.json(await prescriptionOptions(req.user(), idParam(req, 'patient')));
}

/** POST /patients/:patient/prescriptions — issue in the doctor's own name; JSON { document_id } to open and print. Errors: 403, 404, 422. Audited. */
export async function store(req: Request, res: Response) {
    res.json({ document_id: await issuePrescription(req.user(), idParam(req, 'patient'), body(req)) });
}
