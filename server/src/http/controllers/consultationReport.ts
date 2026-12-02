/**
 * «گزارش مشاوره‌ها» (decisions/0236): the consultation path's funnel, reasons with lost revenue,
 * breakdowns, timing and deferred returns. The figures are computed in domain/reports/consultations.ts.
 */
import type { Request, Response } from 'express';
import { CONSULTATION_KINDS, consultationReport, type ConsultationKind } from '../../domain/reports/consultations.js';
import { KPI_WINDOWS, type KpiWindow } from '../../domain/reports/kpis.js';
import { addDays, localDate } from '../../lib/time.js';
import { render } from '../inertia.js';
import { clinicOf, queryStr } from '../support.js';

/** GET /reports/consultations?days=30|90|365&kind=all|new|former — 90 days and all kinds unless asked otherwise. */
export async function index(req: Request, res: Response) {
    const asked = Number(req.query.days);
    const days = (KPI_WINDOWS as readonly number[]).includes(asked) ? (asked as KpiWindow) : 90;
    const rawKind = queryStr(req, 'kind');
    const kind = (rawKind in CONSULTATION_KINDS ? rawKind : 'all') as ConsultationKind;
    const to = localDate();
    const from = addDays(to, -(days - 1));
    await render(req, res, 'Reports/Consultations', { report: await consultationReport(clinicOf(req), from, to, kind), days, kind, windows: KPI_WINDOWS, kinds: CONSULTATION_KINDS, from, to });
}
