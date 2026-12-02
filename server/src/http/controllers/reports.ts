/**
 * «گزارش‌ها» over HTTP (decisions/0345): the catalogue, one report with its filters, chart and table, its Excel
 * file, «گزارش‌ساز» (build, save, change, delete) and pinning a report to «خانه». Who may see what, the figures
 * and the checks are domain/reports' (access.ts, catalogue.ts, run.ts, saved.ts, pins.ts); this file only
 * parses and sends.
 * Never: run a report before openReport (or, in the builder, the dataset check) has said the person may see it.
 */
import type { Request, Response } from 'express';
import { DATASETS } from '../../domain/datasets/registry.js';
import { BUCKETS } from '../../domain/datasets/aggregate.js';
import { datasetOpens, reportContext, type ReportContext } from '../../domain/reports/access.js';
import { catalogueFor, openReport } from '../../domain/reports/catalogue.js';
import { CHART_KINDS, MAX_GROUPS, MAX_MEASURES, checkDefinition, definitionDataset, type ReportDefinition } from '../../domain/reports/definition.js';
import { PERIOD_PRESETS } from '../../domain/reports/periods.js';
import { PIN_DISPLAYS, pinData, pinReport, pinOf, unpinReport } from '../../domain/reports/pins.js';
import { reportWorkbook, runReport, staffOptions, type ReportResult } from '../../domain/reports/run.js';
import { deleteReport, savedReport, saveReport, updateReport } from '../../domain/reports/saved.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { readJson } from '../../db/json.js';
import { back, flash, redirect, render } from '../inertia.js';
import { requestModules } from '../requestClinic.js';
import { idParam, param } from '../router.js';
import { route } from '../routeTable.js';
import { body, clinicOf, queryStr } from '../support.js';

async function contextOf(req: Request): Promise<ReportContext> {
    return reportContext(req.user(), await requestModules(req));
}

/** A dataset as the filter form and the builder draw it: its filters (staff ones get the clinic's people) and columns. */
async function datasetShape(clinicId: number, key: string) {
    const d = definitionDataset(key);
    const staff = d.filters.some((f) => f.kind === 'staff') ? await staffOptions(clinicId) : [];
    return {
        key: d.key,
        label: d.label,
        filters: d.filters.map((f) => ({ key: f.key, label: f.label, kind: f.kind, options: f.options ?? null })),
        columns: d.columns.map((c) => ({ key: c.key, label: c.label, kind: c.kind, groupable: !!c.groupable, summable: !!c.summable })),
        staff,
    };
}

/** GET /reports — the catalogue: ready reports and report pages by audience, then saved reports. No side effects. */
export async function index(req: Request, res: Response) {
    await render(req, res, 'Reports/Index', { catalogue: await catalogueFor(await contextOf(req)) });
}

/**
 * GET /reports/:report — one report (a ready key or a saved id) with the page's filters. Errors: 404 unknown or
 * unseen, 403 a ready report the person may not see, 422 a saved report that no longer fits. No side effects.
 */
export async function show(req: Request, res: Response) {
    const ctx = await contextOf(req);
    const report = await openReport(ctx, param(req, 'report'));
    const result = await runReport(ctx.user, report.definition, { query: req.query as Record<string, unknown>, own: report.own, today: ctx.today });
    await render(req, res, 'Reports/Show', {
        report: { ref: report.ref, title: report.title, description: report.description, source: report.source, saved: report.saved },
        result,
        dataset: await datasetShape(clinicOf(req), report.definition.dataset),
        presets: PERIOD_PRESETS,
        pin_id: await pinOf(ctx.user, report.ref),
        pin_displays: PIN_DISPLAYS,
    });
}

/**
 * GET /reports/:report/excel — the report as .xlsx with the page's filters. Errors as show. Side effect: audit
 * `report.exported` (reportWorkbook).
 */
export async function excel(req: Request, res: Response) {
    const ctx = await contextOf(req);
    const report = await openReport(ctx, param(req, 'report'));
    const file = await reportWorkbook(ctx.user, report.title, report.ref, report.definition, { query: req.query as Record<string, unknown>, own: report.own, today: ctx.today });
    res.set({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${file.asciiName}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'Cache-Control': 'no-store',
    });
    res.end(Buffer.from(file.bytes));
}

/** The builder's definition from the query (`d`, JSON), checked, with what went wrong in words. */
function askedDefinition(req: Request): { raw: unknown; definition: ReportDefinition | null; errors: Record<string, string> } {
    const text = queryStr(req, 'd');
    if (!text) return { raw: null, definition: null, errors: {} };
    const raw = readJson<unknown>(text, null);
    try {
        return { raw, definition: checkDefinition(raw), errors: {} };
    } catch (e) {
        if (e instanceof ValidationError) return { raw, definition: null, errors: e.errors };
        throw e;
    }
}

/**
 * GET /reports/builder[?d=<definition JSON>&id=<saved id>] — «گزارش‌ساز»: the datasets the person may read with
 * their columns and filters, and, for a definition given, its result (or why it does not fit). With `id`, the
 * person's own saved report to change. Errors: 404 a saved report that is not theirs. No side effects.
 */
export async function builder(req: Request, res: Response) {
    const ctx = await contextOf(req);
    const savedId = queryStr(req, 'id');
    const saved = savedId && /^\d+$/.test(savedId) ? await savedReport(ctx, Number(savedId)) : null;
    if (saved && !saved.mine) throw new HttpError(404);
    const asked = askedDefinition(req);
    const start = asked.raw ?? saved?.raw ?? null;
    let result: ReportResult | null = null;
    if (asked.definition) {
        if (!datasetOpens(ctx, asked.definition.dataset)) asked.errors.dataset = 'شما به این فهرست دسترسی ندارید.';
        else result = await runReport(ctx.user, asked.definition, { today: ctx.today });
    }
    const datasets = await Promise.all(DATASETS.filter((d) => datasetOpens(ctx, d.key)).map((d) => datasetShape(clinicOf(req), d.key)));
    await render(req, res, 'Reports/Builder', {
        datasets,
        start,
        saved: saved && { id: saved.id, name: saved.name, shared: saved.shared, broken: saved.broken },
        result,
        problems: asked.errors,
        presets: PERIOD_PRESETS,
        charts: CHART_KINDS,
        buckets: BUCKETS,
        limits: { groups: MAX_GROUPS, measures: MAX_MEASURES },
    });
}

/** POST /reports/saved — save a report from the builder. Errors: 422 (saveReport). Side effect: audit `report.saved`. */
export async function store(req: Request, res: Response) {
    const id = await saveReport(await contextOf(req), body(req));
    flash(req, { success: 'گزارش ذخیره شد.' });
    redirect(req, res, route('reports.show', id));
}

/** PUT /reports/saved/:saved_report — change one's own saved report. Errors: 404, 422. Side effect: audit `report.updated`. */
export async function update(req: Request, res: Response) {
    const id = idParam(req, 'saved_report');
    await updateReport(await contextOf(req), id, body(req));
    flash(req, { success: 'گزارش به‌روز شد.' });
    redirect(req, res, route('reports.show', id));
}

/** DELETE /reports/saved/:saved_report — delete one's own saved report and its pins. Errors: 404. Side effect: audit `report.deleted`. */
export async function destroy(req: Request, res: Response) {
    await deleteReport(req.user(), idParam(req, 'saved_report'));
    flash(req, { success: 'گزارش پاک شد.' });
    redirect(req, res, route('reports.index'));
}

/** POST /dashboard/pins — pin a report (`report`, `display`) to one's «خانه». Errors: 403/404/422 (pinReport). */
export async function pin(req: Request, res: Response) {
    await pinReport(await contextOf(req), body(req));
    flash(req, { success: 'روی «خانه» سنجاق شد.' });
    back(req, res);
}

/** DELETE /dashboard/pins/:pin — take a pin off one's «خانه». Errors: 404 not theirs. */
export async function unpin(req: Request, res: Response) {
    await unpinReport(req.user(), idParam(req, 'pin'));
    flash(req, { success: 'از «خانه» برداشته شد.' });
    back(req, res);
}

/** GET /dashboard/pins/:pin — one pin's figure as JSON, after «خانه»'s first paint. Errors: 404. No side effects. */
export async function pinFigure(req: Request, res: Response) {
    res.json({ data: await pinData(await contextOf(req), idParam(req, 'pin')) });
}
