/**
 * Clinical defaults pages (phase 2.3, decisions/0059): a doctor's own preferences and wire sequence,
 * and the clinic's defaults. Every rule lives in domain/clinical/defaults.ts.
 */
import type { Request, Response } from 'express';
import { db } from '../../db/index.js';
import { JAWS } from '../../domain/clinical/catalogue.js';
import { clinicActions } from '../../domain/services/ownActions.js';
import { preferencesOf, savePreferences } from '../../domain/clinical/defaults.js';
import { templateAction } from '../../domain/clinical/templateShape.js';
import { clinicTemplates } from '../../domain/clinical/treatmentTemplates.js';
import { HttpError } from '../../lib/errors.js';
import { back, flash, render } from '../inertia.js';
import { body, clinicOf } from '../support.js';

/** The signed-in doctor's staff id; preferences are a clinician's own. Throws HttpError 403 for others. */
function ownStaffId(req: Request): number {
    const c = req.user().clinic!;
    if (!c.isClinician) throw new HttpError(403);
    return c.staffId;
}

async function page(req: Request, res: Response, scope: 'mine' | 'clinic', staffId: number | null) {
    const clinicId = clinicOf(req);
    const catalogue = await clinicActions(db(), clinicId);
    await render(req, res, 'ClinicalPreferences/Edit', {
        scope,
        actions: catalogue.filter((a) => a.enabled && a.code !== 'note'),
        prefs: await preferencesOf(db(), clinicId, staffId),
        jaws: JAWS,
        // «پیش‌فرض‌های من در الگوهای درمان» (decisions/0228): a doctor's own values; the clinic's are on each treatment page.
        treatments: scope === 'mine' ? (await clinicTemplates(db(), clinicId)).map((t) => ({ code: t.code, name: t.name, templates: t.templates.map(templateAction) })) : [],
    });
}

/** GET /clinical-preferences/mine: the doctor's own defaults, wire sequence and template values (decisions/0228). */
export async function mine(req: Request, res: Response) {
    await page(req, res, 'mine', ownStaffId(req));
}

/** PUT /clinical-preferences/mine: save them. */
export async function saveMine(req: Request, res: Response) {
    await savePreferences(req.user(), ownStaffId(req), body(req));
    flash(req, { success: 'ترجیحات شما ذخیره شد.' });
    back(req, res);
}

/** GET /clinical-preferences/clinic: the clinic's defaults, under every doctor's. */
export async function clinic(req: Request, res: Response) {
    await page(req, res, 'clinic', null);
}

/** PUT /clinical-preferences/clinic: save them. */
export async function saveClinic(req: Request, res: Response) {
    await savePreferences(req.user(), null, body(req));
    flash(req, { success: 'پیش‌فرض‌های مطب ذخیره شد.' });
    back(req, res);
}
