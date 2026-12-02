/**
 * «انتقال مطب ابری به این سرور» on the install page of a fresh clinic server (decisions/0367, contract §11.3).
 * Open only while the server is not installed (app.ts lets nothing else through then); each change asks for the
 * install key the installer printed, as the install form does. Rules live in domain/handover/moveIn.ts.
 */
import type { Request, Response } from 'express';
import { config } from '../../../config.js';
import { cancelMoveIn, moveProgress, startMoveIn } from '../../../domain/handover/moveIn.js';
import { ValidationError } from '../../../lib/errors.js';
import { back, flash } from '../../inertia.js';
import { body } from '../../support.js';
import { keyMatches } from '../auth.js';

function requireInstallKey(req: Request): void {
    if (config.installKey && !keyMatches(String(body(req).install_key ?? ''), config.installKey)) throw ValidationError.of('install_key', 'کد نصب درست نیست.');
}

/**
 * POST /install/move — begin the move (`url`, `code`, `owner_mobile`, `owner_password`, `install_key`) and go back
 * to the install page, which then shows the progress. 422 with field errors when the cloud refuses.
 * Side effects: the cloud puts the clinic on hold; the copy runs in the background.
 */
export async function start(req: Request, res: Response) {
    requireInstallKey(req);
    const b = body(req);
    if (b.owner_password !== b.owner_password_confirm) throw ValidationError.of('owner_password_confirm', 'تکرار رمز با رمز یکی نیست.');
    await startMoveIn({ url: b.url, code: b.code, owner_mobile: b.owner_mobile ?? '', owner_password: b.owner_password });
    back(req, res, '/install');
}

/** GET /install/move/status — the move's progress as JSON for the page's polling (no patient data). */
export async function status(_req: Request, res: Response) {
    res.set('Cache-Control', 'no-store').json(moveProgress());
}

/** POST /install/move/cancel — give a failed move up; the clinic works in the cloud again. Needs the install key. */
export async function cancel(req: Request, res: Response) {
    requireInstallKey(req);
    await cancelMoveIn();
    flash(req, { success: 'انتقال لغو شد؛ مطب در نسخهٔ ابری مثل قبل کار می‌کند.' });
    back(req, res, '/install');
}
