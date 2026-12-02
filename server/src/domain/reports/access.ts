/**
 * Who may see which report (decisions/0345): the one place the catalogue, the report page, the builder's
 * saved reports and the dashboard's pins ask, so all four always agree.
 *
 * Rules it guarantees:
 * - a report over a dataset needs one of the dataset's permissions (the list page's own) and its module, then
 *   the ready report's own `needs`; a «من» report needs someone who takes patients; a branch comparison
 *   needs a practice in more than one branch of dentistry;
 * - a saved report needs `reports.view` (the builder's permission) as well as its dataset's permission, and is
 *   seen by its maker or, when shared, by the clinic: checked on every read, so a changed role or dataset
 *   takes effect at once;
 * - a linked page needs the full clinic and its route's permission.
 * Never: read rows or figures.
 */
import { db } from '../../db/index.js';
import { localDate, type IsoDate } from '../../lib/time.js';
import type { Modules } from '../app/modules.js';
import { clinicBranches } from '../clinic/branches.js';
import { DATASETS, canSeeDataset } from '../datasets/registry.js';
import type { AuthUser } from '../identity/users.js';
import type { LinkedReport, ReadyReport } from './ready.js';

/** What deciding needs: the person, the clinic's modules that are on, how many branches it works in, today. */
export interface ReportContext {
    user: AuthUser;
    modules: Readonly<Partial<Modules>>;
    branchCount: number;
    today: IsoDate;
}

/** The context for a person, with the clinic's branches read once. No side effects. */
export async function reportContext(user: AuthUser, modules: Readonly<Partial<Modules>>, today: IsoDate = localDate()): Promise<ReportContext> {
    const branchCount = (await clinicBranches(db(), user.clinic!.clinicId)).length;
    return { user, modules, branchCount, today };
}

/** Whether the person may read this dataset here (its permission and its module). */
export function datasetOpens(ctx: ReportContext, key: string): boolean {
    const dataset = DATASETS.find((d) => d.key === key);
    return !!dataset && canSeeDataset(ctx.user, dataset) && (!dataset.module || !!ctx.modules[dataset.module]);
}

/** Whether a ready report opens for the person (see the module's rules). */
export function readyOpens(ctx: ReportContext, r: ReadyReport): boolean {
    if (!datasetOpens(ctx, r.definition.dataset)) return false;
    if (r.needs?.some((p) => !ctx.user.can(p))) return false;
    if (r.own && !ctx.user.clinic?.isProvider) return false;
    return !r.multiBranch || ctx.branchCount > 1;
}

/** Whether a linked report page opens for the person. */
export function linkOpens(ctx: ReportContext, l: LinkedReport): boolean {
    if (!ctx.modules.clinic) return false;
    if (l.provider && !ctx.user.clinic?.isProvider) return false;
    return !l.needs.length || l.needs.some((p) => ctx.user.can(p));
}

/** A saved report's row as access reads it. */
export interface SavedAccessRow {
    clinic_id: number;
    staff_id: number;
    shared: number;
    dataset: string;
}

/** Whether a saved report opens for the person: their clinic, theirs or shared, `reports.view`, and its dataset. */
export function savedOpens(ctx: ReportContext, row: SavedAccessRow): boolean {
    const clinic = ctx.user.clinic;
    if (!clinic || row.clinic_id !== clinic.clinicId || !ctx.user.can('reports.view')) return false;
    if (row.staff_id !== clinic.staffId && !row.shared) return false;
    return datasetOpens(ctx, row.dataset);
}
