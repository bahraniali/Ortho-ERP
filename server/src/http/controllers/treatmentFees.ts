import type { Request, Response } from 'express';
import { categoryFeeMatrix, clearFeeRule, doctorFeeMatrix, feeMatrix, saveFeeRule } from '../../domain/payments/treatmentFees.js';
import { HttpError } from '../../lib/errors.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/**
 * «دستمزد پزشک برای هر درمان» (decisions/0241): the fee rules on a treatment or category (`payments.adjust`),
 * and the JSON matrices the treatment page, the category card and the doctor profile draw them from.
 * The pages call these with fetch, so every answer is JSON; validation errors come back as 422
 * `{ errors: { field: message } }` through the app's error handler. Every rule lives in
 * domain/payments/treatmentFees.ts; the earnings themselves in domain/payments/earnings.ts.
 */

/** PUT /earnings/treatment-rules: a new version of a fee rule on a treatment or category. Audited `treatment_fee_rule.saved`. */
export async function saveRule(req: Request, res: Response) {
    await saveFeeRule(req.user(), body(req));
    res.json({ ok: true });
}

/** DELETE /earnings/treatment-rules: retire a fee rule so the layer above applies again. Audited `treatment_fee_rule.cleared`. */
export async function clearRule(req: Request, res: Response) {
    await clearFeeRule(req.user(), body(req));
    res.json({ ok: true });
}

/** GET /services/:service/fees.json: everyone's and every active doctor's effective fee rule for one treatment, with its source. 404 for another clinic's treatment. */
export async function serviceFees(req: Request, res: Response) {
    res.json(await feeMatrix(clinicOf(req), idParam(req, 'service')));
}

/** GET /services/categories/:category/fees.json: the same for a treatment placed directly in a category. 404 for another clinic's category. */
export async function categoryFees(req: Request, res: Response) {
    res.json(await categoryFeeMatrix(clinicOf(req), idParam(req, 'category')));
}

/**
 * GET /doctors/:staff/fees.json: one doctor's effective fee rule for every active treatment, with its source.
 * Open to the doctor for their own row and to `payments.adjust` for anyone's (403 otherwise); 404 unless a
 * doctor of this clinic.
 */
export async function doctorFees(req: Request, res: Response) {
    const staffId = idParam(req, 'staff');
    const user = req.user();
    if (user.clinic!.staffId !== staffId && !user.can('payments.adjust')) throw new HttpError(403);
    res.json(await doctorFeeMatrix(clinicOf(req), staffId));
}
