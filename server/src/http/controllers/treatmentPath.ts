/**
 * «تغییر مسیر این بیمار» over HTTP (decisions/0312): the page's data for one running treatment, the doctor's change to
 * it, a colleague's suggestion to the doctor, and the desk's «درمان تمام شد» (decisions/0313, treatments/sessionEnd.ts).
 * Parsing and permission live in the domain modules.
 * Never: change a path or start a treatment here.
 */
import type { Request, Response } from 'express';
import { changePath, pathView, suggestPathChange } from '../../domain/treatments/pathChange.js';
import { finishTreatment } from '../../domain/treatments/sessionEnd.js';
import { back, flash } from '../inertia.js';
import { idParam } from '../router.js';
import { body } from '../support.js';

/** GET /treatments/:treatment/path: what is open and ahead on this patient's path, and what may be added (JSON). */
export async function show(req: Request, res: Response) {
    res.json(await pathView(req.user(), idParam(req, 'treatment')));
}

/** POST /treatments/:treatment/path: add, remove or pass a step for this patient only. Audited `treatment.path_changed`. */
export async function change(req: Request, res: Response) {
    await changePath(req.user(), idParam(req, 'treatment'), body(req));
    flash(req, { success: 'مسیر این بیمار تغییر کرد.' });
    back(req, res);
}

/** POST /treatments/:treatment/path/suggest: a task for the treatment's doctor. Audited `treatment.path_suggested`. */
export async function suggest(req: Request, res: Response) {
    await suggestPathChange(req.user(), idParam(req, 'treatment'), body(req));
    flash(req, { success: 'پیشنهاد برای پزشک فرستاده شد.' });
    back(req, res);
}

/** POST /treatments/:treatment/finish: «درمان تمام شد» from the treatment's card. Audited `treatment.finished`. */
export async function finish(req: Request, res: Response) {
    await finishTreatment(req.user(), idParam(req, 'treatment'), body(req));
    flash(req, { success: 'درمان تمام شد.' });
    back(req, res);
}
