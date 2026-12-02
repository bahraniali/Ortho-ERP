/**
 * The data import page (roadmap phase 1.7): upload an Excel or CSV export of the old software,
 * match its columns, check, then import. Owner-only (settings.manage). Rules live in
 * domain/patients/import.ts.
 */
import type { Request, Response } from 'express';
import { IMPORT_FIELDS, IMPORT_KINDS, previewImport, recentImports, runImport } from '../../domain/patients/import.js';
import { render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf, queryStr } from '../support.js';

/** GET /import — the kinds, their fields and the clinic's recent imports with their reports. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Settings/Import', { kinds: IMPORT_KINDS, fields: IMPORT_FIELDS, imports: await recentImports(clinicOf(req)) });
}

/** POST /import/preview?kind=&name= — the raw file; answers headers, samples and a guessed mapping. 422 for an unreadable file. Audited. */
export async function preview(req: Request, res: Response) {
    res.json(await previewImport(req.user(), queryStr(req, 'kind'), queryStr(req, 'name') || null, req.body as Buffer));
}

/** POST /import/:batch/run — {mapping, dry_run}: check or import; answers the report per row. Audited when not a dry run. */
export async function run(req: Request, res: Response) {
    const b = body(req);
    res.json(await runImport(req.user(), idParam(req, 'batch'), b.mapping, b.dry_run !== false));
}
