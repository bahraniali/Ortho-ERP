/**
 * «لبخند ارتو» settings (decisions/0037): list the clinic in Ortho Smile, the treatments it
 * accepts, and the widget for the clinic's own site. Rules live in domain/smile/smile.ts.
 */
import type { Request, Response } from 'express';
import { newWidgetKey, saveSmileSettings, smileSettings, SMILE_TREATMENTS } from '../../domain/smile/smile.js';
import { back, flash, render } from '../inertia.js';
import { body, clinicOf } from '../support.js';

/** GET /settings/smile — the switch, the treatments, and the widget (when the module is active). */
export async function show(req: Request, res: Response) {
    await render(req, res, 'Settings/Smile', { settings: await smileSettings(clinicOf(req)), treatments: SMILE_TREATMENTS });
}

/** PUT /settings/smile — save the switch, treatments and widget sites. 422 for a bad field. Audited. */
export async function update(req: Request, res: Response) {
    await saveSmileSettings(req.user(), body(req));
    flash(req, { success: 'تنظیمات لبخند ارتو ذخیره شد.' });
    back(req, res);
}

/**
 * POST /settings/smile/widget-key — a new widget key, answered once as JSON `{key}` (only its hash
 * is kept). 403 without the `smile_widget` module. Audited.
 */
export async function widgetKey(req: Request, res: Response) {
    res.json({ key: await newWidgetKey(req.user()) });
}
