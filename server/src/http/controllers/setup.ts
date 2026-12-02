/**
 * The setup checklist pages (roadmap phase 2.2, decisions/0012): the full list at /setup and the
 * owner's ticks. The dashboard shows the same state as a card (controllers/dashboard.ts).
 * Every handler needs `settings.manage`; state comes from domain/clinic/onboarding.ts.
 */
import type { Request, Response } from 'express';
import { GROUPS, hideSetup, markStep, setupState } from '../../domain/clinic/onboarding.js';
import { back, render } from '../inertia.js';
import { param } from '../router.js';
import { body, boolean, clinicOf } from '../support.js';

/** GET /setup — every step by group, done or not, with the page that does it. */
export async function show(req: Request, res: Response) {
    await render(req, res, 'Setup', { setup: await setupState(clinicOf(req)), groups: GROUPS });
}

/** POST /setup/steps/:step — tick ({ done: true }) or untick a step by hand. Throws ValidationError('step'). */
export async function mark(req: Request, res: Response) {
    await markStep(req.user(), param(req, 'step'), boolean(body(req).done));
    back(req, res);
}

/** POST /setup/hidden — hide ({ hidden: true }) or show the dashboard card. */
export async function hidden(req: Request, res: Response) {
    await hideSetup(req.user(), boolean(body(req).hidden));
    back(req, res);
}
