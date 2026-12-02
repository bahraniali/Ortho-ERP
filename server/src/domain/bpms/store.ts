import { db, transaction } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { checkGraph, graphSchema, PERSONAL_VERSION, stageByKey, type Graph } from './graph.js';
import { evaluate, type FactSnapshot } from './facts.js';
import { localDate } from '../../lib/time.js';
import { pathContext } from '../services/ownPath.js';

/** Process definitions and their versions: drafts are edited, published versions are frozen. */

export async function listProcesses(clinicId: number) {
    const rows = await db()
        .selectFrom('process_definitions as p')
        .leftJoin('process_versions as v', 'v.id', 'p.current_version_id')
        // Its treatment (decisions/0287): the list reads as «the path of X».
        .leftJoin('services as s', 's.id', 'p.service_id')
        .select(['p.id', 'p.code', 'p.name', 'p.summary', 'p.is_active', 'v.version_no as published_no', 's.id as service_id', 's.name as service_name'])
        .where('p.clinic_id', '=', clinicId)
        .orderBy('s.name')
        .orderBy('p.name')
        .execute();
    const drafts = await db().selectFrom('process_versions').select(['process_id']).where('clinic_id', '=', clinicId).where('status', '=', 'draft').execute();
    const running = await db()
        .selectFrom('process_instances as i')
        .innerJoin('process_versions as v', 'v.id', 'i.process_version_id')
        .select(['v.process_id', (eb) => eb.fn.countAll<number>().as('n')])
        .where('i.clinic_id', '=', clinicId)
        .where('i.status', '=', 'active')
        .groupBy('v.process_id')
        .execute();
    return rows.map((r) => ({ ...r, has_draft: drafts.some((d) => d.process_id === r.id), active_instances: Number(running.find((x) => x.process_id === r.id)?.n ?? 0) }));
}

/** What a path's map is checked against: the visits of its treatment's branch (decisions/0287) and the clinic's paths. */
async function clinicContext(clinicId: number, processId: number) {
    const p = await db().selectFrom('process_definitions').select('service_id').where('id', '=', processId).where('clinic_id', '=', clinicId).executeTakeFirst();
    return pathContext(clinicId, p?.service_id ?? null);
}

export async function processDetail(clinicId: number, id: number) {
    const p = await db().selectFrom('process_definitions').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    // A patient's own path (decisions/0312) is no version of the process: it is listed on that patient's treatment only.
    const versions = await db().selectFrom('process_versions').select(['id', 'version_no', 'status', 'published_at', 'graph']).where('process_id', '=', id).where('status', '!=', PERSONAL_VERSION).orderBy('version_no', 'desc').execute();
    const counts = await db().selectFrom('process_instances').select(['process_version_id', (eb) => eb.fn.countAll<number>().as('n')]).where('clinic_id', '=', clinicId).where('status', '=', 'active').groupBy('process_version_id').execute();
    const draft = versions.find((v) => v.status === 'draft');
    const current = versions.find((v) => v.id === p.current_version_id);
    const editable = readJson<Graph>((draft ?? current)?.graph, { start: 'start', stages: [] });
    // The treatment whose path this is (decisions/0287): the editor names it and links back to its page.
    const owner = p.service_id ? await db().selectFrom('services').select(['id', 'name']).where('id', '=', p.service_id).executeTakeFirst() : undefined;
    return {
        process: { id: p.id, code: p.code, name: p.name, summary: p.summary, is_active: !!p.is_active, current_version_id: p.current_version_id },
        owner: owner ?? null,
        versions: versions.map((v) => ({ id: v.id, version_no: v.version_no, status: v.status, published_at: v.published_at, active_instances: Number(counts.find((c) => c.process_version_id === v.id)?.n ?? 0) })),
        draft_id: draft?.id ?? null,
        graph: editable,
        errors: draft ? checkGraph(editable, await clinicContext(clinicId, id)) : {},
    };
}

const metaSchema = z.object({
    // Optional since the owner's review of the builder (2026-11-08, decisions/0242): a clinic names a
    // process in Persian and never sees the code; one is made up when it is missing.
    code: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'فقط حروف کوچک انگلیسی، عدد و _').optional()),
    name: z.string().trim().min(2).max(120),
    summary: z.string().trim().max(300).nullable().optional(),
});

/** The first `process_<n>` the clinic has not used, for a process made without a code. */
async function freeProcessCode(clinicId: number): Promise<string> {
    const used = new Set((await db().selectFrom('process_definitions').select('code').where('clinic_id', '=', clinicId).execute()).map((r) => r.code));
    let n = used.size + 1;
    while (used.has(`process_${n}`)) n++;
    return `process_${n}`;
}

/**
 * Make a process with a first draft (the given graph, or one blank stage). Input: name, summary and an
 * optional code. Throws a ValidationError on a bad name or a code the clinic already uses. Audits
 * `process.created`.
 */
export async function createProcess(user: AuthUser, input: unknown, graph?: Graph): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const m = parse(metaSchema, input);
    const code = m.code ?? (await freeProcessCode(clinicId));
    const dup = await db().selectFrom('process_definitions').select('id').where('clinic_id', '=', clinicId).where('code', '=', code).executeTakeFirst();
    if (dup) throw ValidationError.of('code', 'این کد قبلاً استفاده شده است.');
    return transaction(async (tx) => {
        const r = await tx.insertInto('process_definitions').values({ clinic_id: clinicId, code, name: m.name, summary: m.summary ?? null }).executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        const g: Graph = graph ?? { start: 'start', stages: [{ key: 'start', label: 'مرحله اول', kind: 'task', role: 'any', description: '', checklist: [], prerequisites: [], on_enter: [], outcomes: [{ key: 'done', label: 'انجام شد', next: null, actions: [] }] }] };
        await tx.insertInto('process_versions').values({ clinic_id: clinicId, process_id: id, version_no: 1, status: 'draft', graph: toJson(g), created_by: user.id }).execute();
        await audit('process.created', { type: 'process', id }, { code }, tx);
        return id;
    });
}

export async function updateProcessMeta(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const m = parse(metaSchema.pick({ name: true, summary: true }).extend({ is_active: z.boolean().optional() }), input);
    const r = await db().updateTable('process_definitions').set({ name: m.name, summary: m.summary ?? null, ...(m.is_active === undefined ? {} : { is_active: m.is_active ? 1 : 0 }), updated_at: new Date() }).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw new HttpError(404);
}

/** Save the draft (creating one from the published version when there is none). Saving never publishes. */
export async function saveDraft(user: AuthUser, id: number, graphInput: unknown): Promise<Record<string, string>> {
    const clinicId = user.clinic!.clinicId;
    const p = await db().selectFrom('process_definitions').select(['id']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    const g = parse(graphSchema, graphInput);
    await transaction(async (tx) => {
        const draft = await tx.selectFrom('process_versions').select('id').where('process_id', '=', id).where('status', '=', 'draft').forUpdate().executeTakeFirst();
        if (draft) await tx.updateTable('process_versions').set({ graph: toJson(g) }).where('id', '=', draft.id).execute();
        else {
            const last = await tx.selectFrom('process_versions').select((eb) => eb.fn.max('version_no').as('n')).where('process_id', '=', id).executeTakeFirst();
            await tx.insertInto('process_versions').values({ clinic_id: clinicId, process_id: id, version_no: Number(last?.n ?? 0) + 1, status: 'draft', graph: toJson(g), created_by: user.id }).execute();
        }
    });
    return checkGraph(g, await clinicContext(clinicId, id));
}

/** Publish the draft. Running instances stay on their version until someone moves them. */
export async function publishDraft(user: AuthUser, id: number): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    return transaction(async (tx) => {
        const draft = await tx.selectFrom('process_versions').selectAll().where('process_id', '=', id).where('clinic_id', '=', clinicId).where('status', '=', 'draft').forUpdate().executeTakeFirst();
        if (!draft) throw ValidationError.of('draft', 'پیش‌نویسی برای ذخیره نیست.');
        const g = parse(graphSchema, readJson(draft.graph, null));
        const errors = checkGraph(g, await clinicContext(clinicId, id));
        if (Object.keys(errors).length) throw new ValidationError(errors);
        await tx.updateTable('process_versions').set({ status: 'retired' }).where('process_id', '=', id).where('status', '=', 'published').execute();
        await tx.updateTable('process_versions').set({ status: 'published', published_by: user.id, published_at: new Date() }).where('id', '=', draft.id).execute();
        await tx.updateTable('process_definitions').set({ current_version_id: draft.id, updated_at: new Date() }).where('id', '=', id).execute();
        await audit('process.published', { type: 'process', id }, { version: draft.version_no }, tx);
        return draft.id;
    });
}

export async function discardDraft(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const p = await db().selectFrom('process_definitions').select(['current_version_id']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!p) throw new HttpError(404);
    if (!p.current_version_id) throw ValidationError.of('draft', 'مسیر درمانی که هنوز فعال نشده فقط یک پیش‌نویس دارد.');
    await db().deleteFrom('process_versions').where('process_id', '=', id).where('status', '=', 'draft').execute();
}

export interface SimulationStep {
    key: string;
    label: string;
    kind: string;
    outcome: string | null;
    note?: string;
}

/**
 * A dry run on a sample patient: walk from the start, taking the outcome picked for each stage
 * (or the first one), with automatic stages deciding on the assumed facts. Repeating stages run
 * `repeat` times before the next outcome in the list is taken, so loops show their exit.
 */
export function simulate(g: Graph, opts: { choices?: Record<string, string>; documents?: string[]; form?: Record<string, unknown>; repeat?: number } = {}): SimulationStep[] {
    const steps: SimulationStep[] = [];
    const visits = new Map<string, number>();
    const history: FactSnapshot['history'] = [];
    let key: string | null = g.start;
    const repeat = opts.repeat ?? 2;
    while (key && steps.length < 60) {
        const s = stageByKey(g, key);
        if (!s) break;
        const n = (visits.get(key) ?? 0) + 1;
        visits.set(key, n);
        const facts: FactSnapshot = { documents: new Set(opts.documents ?? []), form: opts.form ?? {}, history, iteration: n, birthDate: null, today: localDate() };
        const allowed = s.outcomes.filter((o) => !o.when || evaluate(o.when, facts));
        let out = s.kind === 'auto' ? allowed[0] ?? s.outcomes[s.outcomes.length - 1] : allowed.find((o) => o.key === opts.choices?.[key!]) ?? allowed[0];
        // Leave a loop after `repeat` rounds by taking the next outcome that goes elsewhere.
        if (out && out.next === key && n >= repeat) out = allowed.find((o) => o.next !== key) ?? out;
        if (out && out.next && (visits.get(out.next) ?? 0) >= repeat + 1) out = allowed.find((o) => !o.next || (visits.get(o.next) ?? 0) < repeat + 1) ?? out;
        steps.push({ key: s.key, label: s.label, kind: s.kind, outcome: out?.label ?? null, note: s.interval ? `${s.interval.min_days} تا ${s.interval.max_days} روز بعد` : s.kind === 'wait' ? `${s.wait_days} روز انتظار` : undefined });
        if (!out) break;
        history.push({ key: s.key, outcome: out.key, completedAt: new Date() });
        key = out.next;
    }
    return steps;
}
