/**
 * «پیش‌بینی‌ها» (decisions/0115): real visit lengths against the set ones, and when to buy at the
 * pace items are used. The forecasts are computed in forecast.ts beside it; the plugin is index.ts (decisions/0354).
 */
import type { Request, Response } from 'express';
import { applyLength, buyingForecast, LOOKBACK_DAYS, MIN_VISITS, USE_DAYS, visitLengths } from './forecast.js';
import { back, flash, render } from '../../http/inertia.js';
import { idParam } from '../../http/router.js';
import { body, clinicOf } from '../../http/support.js';

/** GET /forecast — both forecasts, and whether the viewer may apply a length (`settings.manage`). */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await render(req, res, 'plugins/forecast/Forecast', {
        lengths: await visitLengths(clinicId),
        buying: await buyingForecast(clinicId),
        rules: { lookback_days: LOOKBACK_DAYS, min_visits: MIN_VISITS, use_days: USE_DAYS },
        canApply: req.user().can('settings.manage'),
    });
}

/** PUT /forecast/lengths/:type — set the type's length to the suggestion (body { minutes }). Audited. */
export async function apply(req: Request, res: Response) {
    await applyLength(req.user(), idParam(req, 'type'), body(req).minutes);
    flash(req, { success: 'مدت نوع نوبت به‌روز شد. نوبت‌های گرفته‌شده تغییر نمی‌کنند.' });
    back(req, res);
}
