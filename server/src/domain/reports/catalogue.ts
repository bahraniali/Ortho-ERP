/**
 * «گزارش‌ها» (decisions/0345): the catalogue each person sees, by audience (ready reports and links to the
 * existing report pages, then saved reports), and opening one report by its reference: a ready report's key or
 * a saved report's id.
 *
 * Rules it guarantees: only what access.ts opens for the person is listed or opened; an audience with nothing
 * the person may see is left out; a saved report that no longer fits its dataset is refused with why.
 * Never: run a report (run.ts) or change one (saved.ts).
 */
import { HttpError } from '../../lib/errors.js';
import { DATASETS } from '../datasets/registry.js';
import { datasetOpens, linkOpens, readyOpens, type ReportContext } from './access.js';
import type { ReportDefinition } from './definition.js';
import { installedPlugins } from '../../plugins/registry.js';
import { AUDIENCES, LINKED_REPORTS, READY_REPORTS, type Audience, type LinkedReport } from './ready.js';
import { savedReport, savedReportsFor, type SavedSummary } from './saved.js';

/** One entry of the catalogue: a ready report (opened by `ref`) or a link to a report page. */
export type CatalogueEntry =
    | { kind: 'ready'; ref: string; title: string; description: string }
    | { kind: 'link'; ref: string; title: string; description: string; route: string; params?: Record<string, string> };

/** The catalogue for a person. */
export interface Catalogue {
    audiences: Array<{ key: Audience; label: string; reports: CatalogueEntry[] }>;
    saved: SavedSummary[];
    /** «گزارش‌ساز» opens for them (`reports.view` and a dataset they may read). */
    can_build: boolean;
}

/** The app's report pages, then the plugins' (decisions/0354), in that order within an audience. */
function linkedReports(): LinkedReport[] {
    // A plugin's audience and permission names are plain strings in the SDK; pluginProblems checked them at start.
    return [...LINKED_REPORTS, ...installedPlugins().flatMap((p) => (p.reports ?? []) as LinkedReport[])];
}

/** The catalogue the person may see. No side effects. */
export async function catalogueFor(ctx: ReportContext): Promise<Catalogue> {
    const audiences = (Object.keys(AUDIENCES) as Audience[])
        .map((key) => ({
            key,
            label: AUDIENCES[key],
            reports: [
                ...READY_REPORTS.filter((r) => r.audience === key && readyOpens(ctx, r)).map((r): CatalogueEntry => ({ kind: 'ready', ref: r.key, title: r.title, description: r.description })),
                ...linkedReports().filter((l) => l.audience === key && linkOpens(ctx, l)).map((l): CatalogueEntry => ({ kind: 'link', ref: l.key, title: l.title, description: l.description, route: l.route, params: l.params })),
            ],
        }))
        .filter((a) => a.reports.length > 0);
    return { audiences, saved: await savedReportsFor(ctx), can_build: canBuild(ctx) };
}

/** Whether «گزارش‌ساز» opens: `reports.view` and at least one dataset the person may read. */
export function canBuild(ctx: ReportContext): boolean {
    return ctx.user.can('reports.view') && DATASETS.some((d) => datasetOpens(ctx, d.key));
}

/** A report opened for the person, ready to run. */
export interface OpenedReport {
    ref: string;
    title: string;
    description: string;
    source: 'ready' | 'saved';
    definition: ReportDefinition;
    /** A «من» report's staff filter, held to the viewer. */
    own: string | null;
    saved: SavedSummary | null;
}

/** Whether a reference names a saved report (its id) rather than a ready one (its key). */
export const isSavedRef = (ref: string): boolean => /^\d{1,10}$/.test(ref);

/**
 * The report `ref` opened for the person. Errors: HttpError 404 for an unknown or unseen report, 403 for a
 * ready report they may not see, 422 for a saved report that no longer fits its dataset. No side effects.
 */
export async function openReport(ctx: ReportContext, ref: string): Promise<OpenedReport> {
    if (isSavedRef(ref)) {
        const s = await savedReport(ctx, Number(ref));
        if (!s.definition) throw new HttpError(422, `گزارش «${s.name}» با فهرستش دیگر جور نیست (${s.broken}). آن را در گزارش‌ساز دوباره بسازید یا پاک کنید.`);
        const { definition, raw: _raw, ...summary } = s;
        return { ref, title: s.name, description: `ساخته‌شده با گزارش‌ساز از فهرست «${s.dataset_label}»`, source: 'saved', definition, own: null, saved: summary };
    }
    const r = READY_REPORTS.find((x) => x.key === ref);
    if (!r) throw new HttpError(404);
    if (!readyOpens(ctx, r)) throw new HttpError(403);
    return { ref, title: r.title, description: r.description, source: 'ready', definition: r.definition, own: r.own ?? null, saved: null };
}
