import type { Request, Response } from 'express';
import { contractsPanel } from '../../domain/payments/doctorContracts.js';
import { earningsBoard, recentSettlements, saveEarningRule, settleEarnings } from '../../domain/payments/earnings.js';
import { treatmentProfits } from '../../domain/payments/treatmentProfit.js';
import { TREATMENT_STATUS } from '../../domain/patients/generated.js';
import { HttpError } from '../../lib/errors.js';
import { addDays, isIsoDate, localDate, type IsoDate } from '../../lib/time.js';
import { back, flash, render } from '../inertia.js';
import { body, clinicOf, queryStr } from '../support.js';

/**
 * «کارکرد پزشک» (phase 4.9, decisions/0081): every doctor's earnings, their rules and the period
 * settlements for finance (`payments.adjust`, routes.ts), and a doctor's own earnings for the doctor.
 * The fee rules per treatment or category (decisions/0241) are in controllers/treatmentFees.ts.
 * Every rule lives in domain/payments/earnings.ts.
 */

/** The period asked for in the query; by default the last 30 days up to today. */
export function period(req: Request): { from: IsoDate; to: IsoDate } {
    const to = queryStr(req, 'to');
    const from = queryStr(req, 'from');
    const end = to && isIsoDate(to) ? to : localDate();
    return { from: from && isIsoDate(from) ? from : addDays(end, -29), to: end };
}

/** GET /earnings[?from&to]: every doctor's work and earning in the period, their rules and the last settlements. */
export async function index(req: Request, res: Response) {
    const clinicId = clinicOf(req);
    const { from, to } = period(req);
    await render(req, res, 'Earnings', { board: await earningsBoard(clinicId, from, to), settlements: await recentSettlements(clinicId), panel: await contractsPanel(clinicId), mine: false });
}

/**
 * GET /earnings/mine[?from&to]: a doctor's own earning and settlements, read only. Open to every
 * staff member in the route table; only a provider gets an answer (403 for anyone else).
 */
export async function mine(req: Request, res: Response) {
    const m = req.user().clinic!;
    // A provider who is not a doctor earns too (decisions/0312).
    if (!m.isProvider) throw new HttpError(403);
    const { from, to } = period(req);
    await render(req, res, 'Earnings', { board: await earningsBoard(m.clinicId, from, to, m.staffId), settlements: await recentSettlements(m.clinicId, m.staffId), panel: await contractsPanel(m.clinicId, m.staffId), mine: true });
}

/** PUT /earnings/rules: a new version of one doctor's rule. Audited `earning_rule.saved`. */
export async function saveRule(req: Request, res: Response) {
    await saveEarningRule(req.user(), body(req));
    flash(req, { success: 'قانون کارکرد ذخیره شد.' });
    back(req, res);
}

/** POST /earnings/settlements: settle one doctor's period. Audited `earning.settled`. */
export async function settle(req: Request, res: Response) {
    await settleEarnings(req.user(), body(req));
    flash(req, { success: 'دوره تسویه شد.' });
    back(req, res);
}

/**
 * GET /earnings/treatments[?status]: each treatment's billed, collected, material cost and margin
 * (decisions/0100), for finance. No side effects.
 */
export async function treatments(req: Request, res: Response) {
    const status = queryStr(req, 'status');
    const valid = status in TREATMENT_STATUS ? status : '';
    await render(req, res, 'TreatmentProfit', { treatments: await treatmentProfits(clinicOf(req), valid), statuses: TREATMENT_STATUS, status: valid });
}

