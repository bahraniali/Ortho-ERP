/**
 * Settings → «دریافت همهٔ اطلاعات مطب» (roadmap phase 2.5, decisions/0015): the page, and the ZIP itself,
 * streamed. Owners only: `settings.manage` can be delegated (decisions/0045), but the ZIP holds every
 * patient opened in clear plus the clinic's integration secrets, so the role must be «مدیر مطب» too
 * (security audit 2026-11-09). Side effect: audit `clinic.exported`.
 *
 * The same download narrowed (decisions/0346): `?filter=<saved filter id>` or `?choice=<JSON of a filtered choice>`
 * gives a filtered backup's readable ZIP, marked `filtered` in its manifest.
 */
import type { Request, Response } from 'express';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parseChoice, scopeForChoice } from '../../domain/backup/filtered.js';
import { listSavedFilters } from '../../domain/backup/savedFilters.js';
import { FULL_SCOPE, type SnapshotScope } from '../../domain/backup/scope.js';
import { exportClinic } from '../../domain/clinic/export.js';
import { localDate } from '../../lib/time.js';
import { render } from '../inertia.js';
import { clinicOf, queryStr } from '../support.js';

/** 403 unless the signed-in person is an owner of this clinic. */
function ownerOnly(req: Request): void {
    if (req.user().clinic?.role !== 'owner') throw new HttpError(403);
}

/** GET /settings/export */
export async function show(req: Request, res: Response) {
    ownerOnly(req);
    await render(req, res, 'Settings/Export');
}

/**
 * The scope a download asks for: a saved filter's or a one-off choice's (decisions/0346), else everything.
 * Errors: HttpError 404 for another clinic's filter; ValidationError (422) for a malformed choice.
 */
async function scopeOf(req: Request, clinicId: number): Promise<SnapshotScope> {
    const filterId = queryStr(req, 'filter');
    const choiceText = queryStr(req, 'choice');
    if (!filterId && !choiceText) return FULL_SCOPE;
    let choice: unknown;
    if (filterId) {
        const saved = (await listSavedFilters(clinicId)).find((f) => String(f.id) === filterId);
        if (!saved) throw new HttpError(404);
        choice = saved.choice;
    } else {
        try {
            choice = JSON.parse(choiceText);
        } catch {
            throw ValidationError.of('choice', 'انتخاب بکاپ موردی خوانا نیست.');
        }
    }
    return scopeForChoice(clinicId, parseChoice(choice));
}

/** GET /settings/export/download — the ZIP (whole, or a filtered backup's with `filter`/`choice`), never cached. */
export async function download(req: Request, res: Response) {
    ownerOnly(req);
    const scope = await scopeOf(req, clinicOf(req));
    const name = `ortho-clinic-${clinicOf(req)}-${scope.kind === 'filtered' ? 'filtered-' : ''}${localDate()}.zip`;
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    await exportClinic(clinicOf(req), (chunk) => res.write(chunk), scope);
    res.end();
}
