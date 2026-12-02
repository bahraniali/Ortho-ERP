import type { Request, Response } from 'express';
import { clinicRules, decideIncentive, pendingIncentives, saveRule } from '../../domain/payments/incentives.js';
import { back, flash, render } from '../inertia.js';
import { idParam } from '../router.js';
import { body, clinicOf } from '../support.js';

/**
 * «جریمه و پاداش» (phase 4.8, decisions/0080): the clinic's rules and the suggestions waiting for
 * finance. Every rule lives in domain/payments/incentives.ts; the routes need `payments.adjust`.
 */

/** GET /incentives: the rules (latest version of each event) and the suggestions to decide. */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    await render(req, res, 'Incentives', { rules: await clinicRules(clinicId), suggestions: await pendingIncentives(clinicId) });
}

/** PUT /incentives/rules: a new version of one event's rule. Audited `incentive_rule.saved`. */
export async function saveRules(req: Request, res: Response) {
    await saveRule(req.user(), body(req));
    flash(req, { success: 'قانون ذخیره شد؛ قراردادهای تازه این نسخه را دارند.' });
    back(req, res);
}

/** POST /incentives/:incentive/decide: approve into the ledger, or dismiss with a note. Audited. */
export async function decide(req: Request, res: Response) {
    await decideIncentive(req.user(), idParam(req, 'incentive'), body(req));
    flash(req, { success: 'تصمیم ثبت شد.' });
    back(req, res);
}
