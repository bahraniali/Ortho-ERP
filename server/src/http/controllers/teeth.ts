/**
 * «چارت دندان» on the record: the odontogram's save (decisions/0322; before it 0118). Rules live in
 * domain/clinical/toothChart.ts.
 */
import type { Request, Response } from 'express';
import { chartPicture, keepDrawnPicture, saveChart } from '../../domain/clinical/toothChart.js';
import { back, flash } from '../inertia.js';
import { idParam } from '../router.js';
import { body } from '../support.js';

/**
 * POST /patients/:patient/teeth — save the patient's odontogram as a new version with its pictures (cleaned).
 * Field errors on `payload` or `picture`; 404 for another clinic's patient. Audited `tooth.charted`.
 */
export async function store(req: Request, res: Response) {
    await saveChart(req.user(), idParam(req, 'patient'), body(req));
    flash(req, { success: 'چارت ذخیره شد.' });
    back(req, res);
}

/**
 * GET /patients/:patient/teeth — the patient's chart as JSON for the tooth pickers' picture (decisions/0322):
 * `{ payload, picture }`, the picture null when the browser must draw it. 404 for another clinic's patient.
 * Not audited: the pickers sit on pages that already opened the patient's record.
 */
export async function show(req: Request, res: Response) {
    res.json(await chartPicture(req.user(), idParam(req, 'patient')));
}

/**
 * POST /patients/:patient/teeth/picture — a picture the browser drew of the patient's current chart (decisions/0326),
 * `{ view, stamp, picture }`; answers `{ kept }` (false when the chart changed since). 404 for another clinic's patient.
 */
export async function picture(req: Request, res: Response) {
    res.json({ kept: await keepDrawnPicture(req.user(), idParam(req, 'patient'), body(req)) });
}
