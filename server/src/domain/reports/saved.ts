/**
 * Reports saved from «گزارش‌ساز» (decisions/0345): a name, the maker, whether the clinic shares it, and its
 * definition (definition.ts).
 *
 * Rules it guarantees:
 * - a definition is checked against its dataset when saved and again every time it is read; one that no
 *   longer fits is listed to its maker as broken (to fix or delete), never run;
 * - who sees one is access.ts's savedOpens, on every read; only the maker changes or deletes it, and deleting
 *   it takes its pins off every «خانه»;
 * - saving, changing and deleting are audited (`report.saved`, `report.updated`, `report.deleted`, name only).
 * Never: read another clinic's reports.
 */
import { db } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { DATASETS } from '../datasets/registry.js';
import type { AuthUser } from '../identity/users.js';
import { savedOpens, type ReportContext } from './access.js';
import { checkDefinition, type ReportDefinition } from './definition.js';

/** A saved report in a list. `broken` says why its definition no longer fits its dataset, else null. */
export interface SavedSummary {
    id: number;
    name: string;
    shared: boolean;
    mine: boolean;
    dataset: string;
    dataset_label: string;
    broken: string | null;
}

/** A saved report opened: its summary and, when it fits its dataset, its checked definition. */
export interface SavedReport extends SavedSummary {
    definition: ReportDefinition | null;
    /** The stored definition as it is, for the builder to start from when it is broken. */
    raw: unknown;
}

type Row = { id: number; clinic_id: number; staff_id: number; name: string; shared: number; definition: unknown };

const datasetOfRaw = (raw: unknown): string => (raw && typeof raw === 'object' && typeof (raw as { dataset?: unknown }).dataset === 'string' ? (raw as { dataset: string }).dataset : '');

function opened(ctx: ReportContext, row: Row): SavedReport {
    const raw = readJson<unknown>(row.definition, null);
    let definition: ReportDefinition | null = null;
    let broken: string | null = null;
    try {
        definition = checkDefinition(raw);
    } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        broken = e.message;
    }
    const dataset = datasetOfRaw(raw);
    return {
        id: row.id,
        name: row.name,
        shared: !!row.shared,
        mine: row.staff_id === ctx.user.clinic?.staffId,
        dataset,
        dataset_label: DATASETS.find((d) => d.key === dataset)?.label ?? '—',
        broken,
        definition,
        raw,
    };
}

const access = (row: Row) => ({ clinic_id: row.clinic_id, staff_id: row.staff_id, shared: row.shared, dataset: datasetOfRaw(readJson<unknown>(row.definition, null)) });

/** A maker always sees their own report, even when its dataset is gone (to delete it); others need savedOpens. */
const visible = (ctx: ReportContext, row: Row) => savedOpens(ctx, access(row)) || (row.staff_id === ctx.user.clinic?.staffId && ctx.user.can('reports.view'));

const rows = (clinicId: number) => db().selectFrom('saved_reports').select(['id', 'clinic_id', 'staff_id', 'name', 'shared', 'definition']).where('clinic_id', '=', clinicId);

/** The saved reports the person may see: theirs, then the clinic's shared ones, by name. No side effects. */
export async function savedReportsFor(ctx: ReportContext): Promise<SavedSummary[]> {
    const clinic = ctx.user.clinic;
    if (!clinic || !ctx.user.can('reports.view')) return [];
    const found = await rows(clinic.clinicId)
        .where((eb) => eb.or([eb('staff_id', '=', clinic.staffId), eb('shared', '=', 1)]))
        .orderBy('name')
        .execute();
    return found
        .filter((r) => visible(ctx, r))
        .map((r) => {
            const { definition: _d, raw: _r, ...summary } = opened(ctx, r);
            return summary;
        })
        .sort((a, b) => Number(b.mine) - Number(a.mine));
}

/** One saved report the person may see. Errors: HttpError 404 when it is not theirs to see (or not there). */
export async function savedReport(ctx: ReportContext, id: number): Promise<SavedReport> {
    const row = await rows(ctx.user.clinic!.clinicId).where('id', '=', id).executeTakeFirst();
    if (!row || !visible(ctx, row)) throw new HttpError(404);
    return opened(ctx, row);
}

const saveSchema = z.object({
    name: z.string().trim().min(1).max(120),
    shared: z.preprocess((v) => v === true || v === 1 || v === '1' || v === 'true', z.boolean()),
    definition: z.unknown(),
});

/** The input checked: a name, the shared flag and a definition that fits its dataset and the person may read. */
function checked(ctx: ReportContext, input: unknown): { name: string; shared: boolean; definition: ReportDefinition } {
    const v = parse(saveSchema, input);
    const definition = checkDefinition(v.definition);
    if (!savedOpens(ctx, { clinic_id: ctx.user.clinic!.clinicId, staff_id: ctx.user.clinic!.staffId, shared: 0, dataset: definition.dataset })) throw ValidationError.of('dataset', 'شما به این فهرست دسترسی ندارید.');
    return { name: v.name, shared: v.shared, definition };
}

/**
 * Save a new report for the person. Input: `{ name, shared, definition }`. Result: its id. Errors:
 * ValidationError for a missing name or a definition that does not fit or that the person may not read.
 * Side effect: audit `report.saved`.
 */
export async function saveReport(ctx: ReportContext, input: unknown): Promise<number> {
    const v = checked(ctx, input);
    const clinic = ctx.user.clinic!;
    const r = await db().insertInto('saved_reports').values({ clinic_id: clinic.clinicId, staff_id: clinic.staffId, name: v.name, shared: v.shared ? 1 : 0, definition: toJson(v.definition) }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('report.saved', { type: 'saved_report', id }, { name: v.name, dataset: v.definition.dataset, shared: v.shared });
    return id;
}

/** The person's own saved report, for a change. Errors: HttpError 404 when it is not theirs. */
async function own(user: AuthUser, id: number): Promise<Row> {
    const row = await rows(user.clinic!.clinicId).where('id', '=', id).where('staff_id', '=', user.clinic!.staffId).executeTakeFirst();
    if (!row) throw new HttpError(404);
    return row;
}

/** Change the person's own saved report. Input as saveReport. Errors as saveReport, and 404. Side effect: audit `report.updated`. */
export async function updateReport(ctx: ReportContext, id: number, input: unknown): Promise<void> {
    await own(ctx.user, id);
    const v = checked(ctx, input);
    await db().updateTable('saved_reports').set({ name: v.name, shared: v.shared ? 1 : 0, definition: toJson(v.definition), updated_at: new Date() }).where('id', '=', id).execute();
    await audit('report.updated', { type: 'saved_report', id }, { name: v.name, dataset: v.definition.dataset, shared: v.shared });
}

/** Delete the person's own saved report and its pins. Errors: HttpError 404 when it is not theirs. Side effect: audit `report.deleted`. */
export async function deleteReport(user: AuthUser, id: number): Promise<void> {
    const row = await own(user, id);
    await db().transaction().execute(async (tx) => {
        await tx.deleteFrom('dashboard_pins').where('clinic_id', '=', row.clinic_id).where('saved_report_id', '=', id).execute();
        await tx.deleteFrom('saved_reports').where('id', '=', id).execute();
    });
    await audit('report.deleted', { type: 'saved_report', id }, { name: row.name });
}
