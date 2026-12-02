/**
 * «فعال‌سازی نسخهٔ ابری» on the clinic server's «نسخهٔ ابری» page (decisions/0366): activate with the mirror's
 * address and its one-time code, or deactivate. Rules live in domain/sync/activation.ts.
 */
import type { Request, Response } from 'express';
import { activateCloud, deactivateCloud } from '../../../domain/sync/activation.js';
import { back, flash } from '../../inertia.js';
import { body } from '../../support.js';

/**
 * POST /settings/cloud/activate — `{url, code}`; pairs with the mirror and starts the full copy. Needs
 * settings.manage. Errors on the fields `url` and `code`. Side effects: see `activateCloud` (audited).
 */
export async function activate(req: Request, res: Response) {
    const { url, code } = body(req);
    await activateCloud(String(url ?? ''), String(code ?? ''));
    flash(req, { success: 'نسخهٔ ابری وصل شد؛ ارسال نسخهٔ اولیه شروع شد.' });
    back(req, res);
}

/** POST /settings/cloud/deactivate — stops the cloud copy and keeps local data. Needs settings.manage. Audited. */
export async function deactivate(req: Request, res: Response) {
    await deactivateCloud();
    flash(req, { success: 'نسخهٔ ابری غیرفعال شد؛ همهٔ داده‌ها روی سرور مطب ماند.' });
    back(req, res);
}
