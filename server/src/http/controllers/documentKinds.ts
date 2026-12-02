import { libraryUse } from '../../domain/services/links.js';
import { BASE_CONDITIONS, CLAUSE_KINDS, clinicClauses, MERGE_FIELDS, saveClause } from '../../domain/patients/contractClauses.js';
import type { Request, Response } from 'express';
import { GROUPS } from '../../domain/patients/documentCatalogue.js';
import { addKind, clinicKinds, setKindHidden, setKindValidity } from '../../domain/patients/documentKinds.js';
import { clinicTexts, saveText } from '../../domain/patients/documentTexts.js';
import { back, flash, render } from '../inertia.js';
import { body, clinicOf } from '../support.js';

/**
 * Settings → «انواع مدرک» (decisions/0064): the clinic's document kinds by group. A clinic adds its
 * own kinds and hides base ones it never files; nothing is deleted.
 */

/** The page: every kind of the clinic, hidden ones included, and the groups to add to. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Settings/DocumentKinds', {
        kinds: await clinicKinds(clinicOf(req)),
        groups: Object.entries(GROUPS).map(([key, g]) => ({ key, label: g.label })),
    });
}

/** Add a clinic's own kind. Errors: 422 on an empty or repeated name. Side effects: audited. */
export async function store(req: Request, res: Response) {
    await addKind(req.user(), body(req));
    flash(req, { success: 'نوع مدرک اضافه شد.' });
    back(req, res);
}

/** Hide a kind from new documents (`hidden: true`) or offer it again. Errors: 404 for an unknown code. */
/** Switch a kind on or off (`hidden`), or set its validity (`validity`, decisions/0197). */
export async function update(req: Request, res: Response) {
    const b = body(req);
    if ('validity' in b) await setKindValidity(req.user(), String(req.params.kind), b.validity);
    else await setKindHidden(req.user(), String(req.params.kind), b.hidden === true);
    back(req, res);
}

/** Settings → «متن قرارداد و رضایت‌نامه» (decisions/0076): the clinic's wording of each, latest version, and the clause library (decisions/0187). */
export async function texts(req: Request, res: Response) {
    await render(req, res, 'Settings/DocumentTexts', { texts: await clinicTexts(clinicOf(req)), clauses: await clinicClauses(clinicOf(req)), fields: MERGE_FIELDS, conditions: BASE_CONDITIONS, kinds: CLAUSE_KINDS, used_in: (await libraryUse(clinicOf(req))).clauses });
}

/** Save a clause of the library (decisions/0187): new, or a new version of one; signed pages keep their text. Errors: 422, 404. Audited. */
export async function saveClauseRoute(req: Request, res: Response) {
    await saveClause(req.user(), body(req));
    flash(req, { success: 'بند ذخیره شد؛ از سند بعدی به کار می‌رود.' });
    back(req, res);
}

/** Save a new version of one text; signed documents keep the wording they showed. Errors: 422. Audited. */
export async function saveTexts(req: Request, res: Response) {
    await saveText(req.user(), body(req));
    flash(req, { success: 'متن ذخیره شد؛ از سند بعدی به کار می‌رود.' });
    back(req, res);
}
