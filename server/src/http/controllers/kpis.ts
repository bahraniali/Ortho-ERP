/**
 * «عملکرد مطب» (decisions/0113): the clinic's five numbers for a window and the one before it.
 * The figures are computed in domain/reports/kpis.ts.
 */
import type { Request, Response } from 'express';
import { clinicKpis, KPI_WINDOWS, type KpiWindow } from '../../domain/reports/kpis.js';
import { leadFunnel } from '../../domain/reports/funnel.js';
import { render } from '../inertia.js';
import { clinicOf } from '../support.js';

/** GET /kpis?days=30|90|365 — 90 days unless another offered window is asked for. */
export async function index(req: Request, res: Response) {
    const asked = Number(req.query.days);
    const days = (KPI_WINDOWS as readonly number[]).includes(asked) ? (asked as KpiWindow) : 90;
    const kpis = await clinicKpis(clinicOf(req), days);
    // «از متقاضی تا درمان» for the same window (decisions/0138).
    await render(req, res, 'Reports/Kpis', { kpis, funnel: await leadFunnel(clinicOf(req), kpis.current.from, kpis.current.to), windows: KPI_WINDOWS });
}
