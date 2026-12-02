/**
 * Settings → «بسته‌ها» (roadmap phase 2.3, decisions/0013): the packages on sale in Ortho Core,
 * the clinic's subscriptions and buying from the clinic's wallet. Needs `settings.manage`.
 */
import type { Request, Response } from 'express';
import { buyPackage, packagesView } from '../../domain/clinic/packages.js';
import { back, flash, render } from '../inertia.js';
import { body, clinicOf } from '../support.js';

/** GET /settings/packages */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Settings/Packages', { view: await packagesView(clinicOf(req)) });
}

/** POST /settings/packages — body { plan, months, key }. Side effects: a charge in Core, audit. */
export async function buy(req: Request, res: Response) {
    const b = body(req);
    await buyPackage(req.user(), { plan: b.plan, months: b.months, key: b.key });
    flash(req, { success: 'بسته خریده شد.' });
    back(req, res);
}
