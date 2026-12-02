/**
 * Settings → «امکانات» (decisions/0017): the modules Ortho Core has rolled out to this clinic,
 * turning a free one on and buying a priced one. Needs `settings.manage`.
 */
import type { Request, Response } from 'express';
import { activateModule, buyModule, modulesView } from '../../domain/app/moduleShop.js';
import { back, flash, render } from '../inertia.js';
import { body, clinicOf } from '../support.js';

/** GET /settings/modules */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Settings/Modules', { view: await modulesView(clinicOf(req)) });
}

/** POST /settings/modules/:module/activate — a free public module. Side effects: Core, audit. */
export async function activate(req: Request, res: Response) {
    await activateModule(req.user(), String(req.params.module));
    flash(req, { success: 'امکان فعال شد.' });
    back(req, res);
}

/** POST /settings/modules/buy — body { plan, months, key }. Side effects: a charge in Core, audit. */
export async function buy(req: Request, res: Response) {
    const b = body(req);
    await buyModule(req.user(), { plan: b.plan, months: b.months, key: b.key });
    flash(req, { success: 'امکان خریده و فعال شد.' });
    back(req, res);
}
