/**
 * «پزشکان همکار» (decisions/0283): the clinic's list of colleague doctors, and the letter's «به:» picker that
 * searches it and Ortho.ir's directory. Only parses and answers; the rules are in domain/letters/colleagues.ts.
 */
import type { Request, Response } from 'express';
import { archiveColleague, findRecipients, listColleagues, saveColleague } from '../../domain/letters/colleagues.js';
import { orthoIrAppEnabled } from '../../domain/ortho/orthoIrApp.js';
import { back, expectsJson, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';

/** GET /colleagues: the list, with whether Ortho.ir's directory can be searched from here. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Letters/Colleagues', { colleagues: await listColleagues(clinicOf(req)), orthoIr: orthoIrAppEnabled() });
}

/** GET /colleagues/find?q: the picker's matches, `{ colleagues, ortho, ortho_state }`. No side effects. */
export async function find(req: Request, res: Response) {
    res.json(await findRecipients(req.user(), queryStr(req, 'q') ?? ''));
}

/**
 * POST /colleagues: add one (from the list's form, or a doctor picked from Ortho.ir in a letter, which gets
 * `{ id }` back as JSON). Errors: ValidationError per field. Audited `colleague.saved`.
 */
export async function store(req: Request, res: Response) {
    const id = await saveColleague(req.user(), null, body(req));
    if (expectsJson(req)) return void res.json({ id });
    flash(req, { success: 'پزشک به فهرست اضافه شد.' });
    back(req, res);
}

/** PUT /colleagues/:colleague: change one. Errors: 404, ValidationError per field. Audited `colleague.saved`. */
export async function update(req: Request, res: Response) {
    await saveColleague(req.user(), idParam(req, 'colleague'), body(req));
    flash(req, { success: 'ذخیره شد.' });
    back(req, res);
}

/** DELETE /colleagues/:colleague: take one off the list. Errors: 404. Audited `colleague.archived`. */
export async function destroy(req: Request, res: Response) {
    await archiveColleague(req.user(), idParam(req, 'colleague'));
    flash(req, { success: 'از فهرست برداشته شد.' });
    back(req, res);
}
