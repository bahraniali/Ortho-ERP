import type { Request, Response } from 'express';
import { setInstructions } from '../../domain/app/instructions.js';
import { back, flash } from '../inertia.js';
import { idParam } from '../router.js';
import { body } from '../support.js';

/**
 * The doctor's instructions (owner's scenario S5, decisions/0020): each patient's own list on the patient page.
 * The clinic's ready texts are each treatment's advice now, edited on its page (controllers/treatmentAdvice.ts,
 * decisions/0289).
 */

/**
 * Save one patient's whole list. For a patient in the app the lab is told first and the patient's
 * phone gets a push; errors: 422 (text), 503 (lab unreachable, nothing changed).
 */
export async function patientUpdate(req: Request, res: Response) {
    await setInstructions(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'دستورهای بیمار ذخیره شد.' });
    back(req, res);
}
