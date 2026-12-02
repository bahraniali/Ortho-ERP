/**
 * Reports pinned to «خانه» (decisions/0345): a person pins a ready or saved report's headline figure (its first
 * measure's total) or a small chart; the dashboard's `pins` widget lists them with the page and each pin's
 * figure is fetched on its own after the first paint, like every slow widget (decisions/0239).
 *
 * Rules it guarantees: a pin is the person's own (clinic and staff row); it is listed and run only while
 * the person may still open its report (access.ts, on every read), so a changed role hides it without a
 * write; one pin per report per person (pinning again changes how it shows); at most MAX_PINS each.
 * Never: show another person's pins, or run a report the person may not open.
 */
import { db } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import type { AuthUser } from '../identity/users.js';
import type { ReportContext } from './access.js';
import { isSavedRef, openReport, type OpenedReport } from './catalogue.js';
import { runReport, type MeasureHead, type ReportResult } from './run.js';

/** How a pin shows: the headline figure, or a small chart of its first grouping. */
export const PIN_DISPLAYS = { figure: 'عدد اصلی', chart: 'نمودار کوچک' } as const;
export type PinDisplay = keyof typeof PIN_DISPLAYS;

/** The most pins one person keeps: «خانه» stays a page to glance at. */
export const MAX_PINS = 8;

/** A pin as the dashboard lists it (without its figure). */
export interface PinView {
    id: number;
    ref: string;
    title: string;
    display: PinDisplay;
}

/** A pin's figure: the headline and, for a chart, its points. */
export interface PinData extends PinView {
    headline: MeasureHead & { value: number };
    series: ReportResult['series'];
    chart: ReportResult['chart'];
    count: number;
}

type PinRow = { id: number; report_key: string | null; saved_report_id: number | null; display: string; sort: number };

const refOf = (p: PinRow) => (p.saved_report_id ? String(p.saved_report_id) : (p.report_key ?? ''));

const pinRows = (user: AuthUser) =>
    db().selectFrom('dashboard_pins').select(['id', 'report_key', 'saved_report_id', 'display', 'sort']).where('clinic_id', '=', user.clinic!.clinicId).where('staff_id', '=', user.clinic!.staffId);

/** The report behind a pin when the person may still open it, else null. */
async function opens(ctx: ReportContext, ref: string): Promise<OpenedReport | null> {
    try {
        return await openReport(ctx, ref);
    } catch (e) {
        if (e instanceof HttpError) return null;
        throw e;
    }
}

/** The person's pins they may still open, in their order. No side effects. */
export async function pinsFor(ctx: ReportContext): Promise<PinView[]> {
    if (!ctx.user.clinic?.staffId) return [];
    const rows = await pinRows(ctx.user).orderBy('sort').orderBy('id').execute();
    const views = await Promise.all(
        rows.map(async (p): Promise<PinView | null> => {
            const report = await opens(ctx, refOf(p));
            return report && { id: p.id, ref: report.ref, title: report.title, display: p.display === 'chart' ? 'chart' : 'figure' };
        }),
    );
    return views.filter((v): v is PinView => v !== null);
}

const pinSchema = z.object({
    report: z.string().trim().min(1).max(40),
    display: z.enum(Object.keys(PIN_DISPLAYS) as [PinDisplay, ...PinDisplay[]]).default('figure'),
});

/**
 * Pin a report to the person's «خانه», or change how an existing pin of it shows. Input: `{ report: ref,
 * display }`. Result: the pin's id. Errors: ValidationError for a bad input or the MAX_PINS limit; HttpError
 * 403/404/422 for a report the person may not open (openReport). No audit: it is the person's own page.
 */
export async function pinReport(ctx: ReportContext, input: unknown): Promise<number> {
    const v = parse(pinSchema, input);
    const report = await openReport(ctx, v.report);
    const saved = isSavedRef(report.ref) ? Number(report.ref) : null;
    const mine = await pinRows(ctx.user).execute();
    const existing = mine.find((p) => refOf(p) === report.ref);
    if (existing) {
        await db().updateTable('dashboard_pins').set({ display: v.display }).where('id', '=', existing.id).execute();
        return existing.id;
    }
    if (mine.length >= MAX_PINS) throw ValidationError.of('report', `حداکثر ${MAX_PINS.toLocaleString('fa-IR')} گزارش روی «خانه» جا می‌شود؛ یکی را بردارید.`);
    const sort = Math.max(0, ...mine.map((p) => p.sort)) + 1;
    const clinic = ctx.user.clinic!;
    const r = await db()
        .insertInto('dashboard_pins')
        .values({ clinic_id: clinic.clinicId, staff_id: clinic.staffId, report_key: saved ? null : report.ref, saved_report_id: saved, display: v.display, sort })
        .executeTakeFirstOrThrow();
    return Number(r.insertId);
}

/** Take a pin off the person's «خانه». Errors: HttpError 404 when the pin is not theirs. */
export async function unpinReport(user: AuthUser, id: number): Promise<void> {
    const r = await db().deleteFrom('dashboard_pins').where('id', '=', id).where('clinic_id', '=', user.clinic!.clinicId).where('staff_id', '=', user.clinic!.staffId).executeTakeFirst();
    if (!Number(r.numDeletedRows)) throw new HttpError(404);
}

/**
 * One pin's figure, run now. Errors: HttpError 404 when the pin is not the person's or its report no longer
 * opens for them. No side effects.
 */
export async function pinData(ctx: ReportContext, id: number): Promise<PinData> {
    const row = await pinRows(ctx.user).where('id', '=', id).executeTakeFirst();
    const report = row && (await opens(ctx, refOf(row)));
    if (!row || !report) throw new HttpError(404);
    const result = await runReport(ctx.user, report.definition, { own: report.own, today: ctx.today });
    return {
        id: row.id,
        ref: report.ref,
        title: report.title,
        display: row.display === 'chart' ? 'chart' : 'figure',
        headline: { ...result.measures[0], value: result.totals[0] ?? 0 },
        series: result.series,
        chart: result.chart,
        count: result.count,
    };
}

/** The person's pin of this report, or null: the report page offers to pin it or take it off. No side effects. */
export async function pinOf(user: AuthUser, ref: string): Promise<number | null> {
    if (!user.clinic?.staffId) return null;
    return (await pinRows(user).execute()).find((p) => refOf(p) === ref)?.id ?? null;
}
