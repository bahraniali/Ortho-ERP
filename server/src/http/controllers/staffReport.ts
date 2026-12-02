/**
 * «کار همکاران» (decisions/0302): the manager's report of each person's calls, bookings and late follow-ups, by day
 * or week. The figures are computed in domain/reports/staffActivity.ts; this handler only reads the query.
 */
import type { Request, Response } from 'express';
import { ACTIVITY_PERIODS, staffActivity, type ActivityPeriod } from '../../domain/reports/staffActivity.js';
import { render } from '../inertia.js';
import { clinicOf, queryStr } from '../support.js';

/** GET /reports/staff?by=day|week — by day (the last 14) unless asked by week (the last 8). `tasks.oversee`. */
export async function index(req: Request, res: Response) {
    const by = (queryStr(req, 'by') in ACTIVITY_PERIODS ? queryStr(req, 'by') : 'day') as ActivityPeriod;
    await render(req, res, 'Reports/Staff', { report: await staffActivity(clinicOf(req), by), periods: ACTIVITY_PERIODS });
}
