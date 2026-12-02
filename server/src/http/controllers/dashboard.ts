/**
 * The dashboard («خانه», decisions/0239): each person's widgets in their role's order, the cheap
 * ones with the page and the rest by one JSON call each after the first paint. Which widgets a person
 * sees and what each holds is decided in domain/dashboard/widgets.ts; this file only parses and sends.
 * On the desktop edition, whoever manages settings also gets the warning when the nightly backup is
 * late (decisions/0369), and on a server without Ortho Core the notice of a newer public version (decisions/0376).
 */
import type { Request, Response } from 'express';
import { backupStatus } from '../../domain/backup/desktop/backup.js';
import { availablePublicUpdate } from '../../domain/system/publicUpdates.js';
import { dashboardFor, widgetContext, widgetData } from '../../domain/dashboard/widgets.js';
import { render } from '../inertia.js';
import { requestModules } from '../requestClinic.js';

async function contextOf(req: Request) {
    return widgetContext(req.user(), !!(await requestModules(req)).clinic);
}

/** GET / — the dashboard: the person's widgets, eager ones with their data. No side effects. */
export async function show(req: Request, res: Response) {
    const ctx = await contextOf(req);
    const manages = req.user().can('settings.manage');
    const backup = manages ? await backupWarning() : null;
    const update = manages ? await availablePublicUpdate() : null;
    await render(req, res, 'Dashboard', { today: ctx.today, widgets: await dashboardFor(ctx), backup, update });
}

/**
 * The desktop's backup warning (contract §13.4, decisions/0369): shown while the state is late,
 * failed or unset; null otherwise and always on the cloud edition.
 */
async function backupWarning() {
    const s = await backupStatus();
    return s.state === 'late' || s.state === 'failed' || s.state === 'unset' ? { state: s.state, last_success_at: s.lastSuccessAt } : null;
}

/**
 * GET /dashboard/widgets/:widget — one widget's data as JSON. Errors: 404 an unknown widget, 403 one
 * this person may not see. No side effects.
 */
export async function widget(req: Request, res: Response) {
    res.json({ data: await widgetData(await contextOf(req), String(req.params.widget)) });
}
