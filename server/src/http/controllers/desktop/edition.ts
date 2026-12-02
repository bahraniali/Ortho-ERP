/**
 * «نسخهٔ ابری» (decisions/0358): the settings page that shows this server's clinic mode and the sync
 * status. Read-only here; activate-cloud adds its forms to the same page.
 */
import type { Request, Response } from 'express';
import { isDesktop, isMirror } from '../../../domain/edition/edition.js';
import { syncStatus } from '../../../domain/edition/status.js';
import { cloudLinkError } from '../../../domain/sync/activation.js';
import { HttpError } from '../../../lib/errors.js';
import { render } from '../../inertia.js';

/**
 * GET /settings/cloud — the mode (the page names it in Persian), `syncStatus()` and the link's last error
 * (activate-cloud, decisions/0366); needs settings.manage.
 * Throws 404 on a plain cloud server: there the page has nothing to show, and the forms activate-cloud
 * adds here must never reach the clinics of the multi-clinic cloud (contract §4.3).
 */
export async function show(req: Request, res: Response) {
    if (!isDesktop() && !isMirror()) throw new HttpError(404);
    await render(req, res, 'Settings/Cloud', { status: await syncStatus(), linkError: await cloudLinkError() });
}
