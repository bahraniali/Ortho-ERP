/**
 * A clinic's services as stored: their definitions (drafts, versions, publishing), the data of the list and detail
 * pages, and copying a definition from another service.
 * Rules it guarantees: publishing makes a new version, and treatments keep the version they started with.
 */
import { emit } from '../events/events.js';
import { bundleKindFor, closeEndedPeriodic, placeInBundle } from '../treatments/bundles.js';
import { fillNationalCode, teethOf } from '../patients/patients.js';
import { recordSingleRow } from '../treatments/planRows.js';
import { freeParent } from '../treatments/linked.js';
import { referralTreatmentEnded } from '../treatments/referrals.js';
import { creditConsultFees } from '../crm/consultFeeCredit.js';
import { becomePatient, CONSULTATION_SERVICE } from '../patients/status.js';
import { db, transaction, type Tx } from '../../db/index.js';
import { closeLeadsOnTreatment } from '../crm/leads.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { cancelInstance, startInstance } from '../bpms/engine.js';
import { ownPathOf } from './ownPath.js';
import { graphSchema, type Graph } from '../bpms/graph.js';
import { hasSessions, labPlacedBySteps, pathSessions, sessionsWithActions, visitSessions, withLabRows } from './sessionShape.js';
import { serviceCodeFor } from './serviceCode.js';
import { unpublishedChanges } from './draftChanges.js';
import { pathLosses, type StageLoss } from './pathLosses.js';
import { adoptSessions, copyAdvice, ensureSessionVisits, holdVisitsForLab, makeOwnPath, pathFollowsSessions, publishSessionPath, renamePathVisits, sessionVisitErrors } from './treatmentSessions.js';
import { conditionsFor, conditionsView } from './treatmentConditions.js';
import type { AuthUser } from '../identity/users.js';
import { cancelInstanceAppointments } from '../scheduling/booking.js';
import { BRANCHES, type Branch } from './branches.js';
import { placeService, rootCategoryFor } from './categories.js';
import { currentCatalogue } from '../clinical/catalogueStore.js';
import { templateRefErrors, templateVisitErrors } from '../clinical/templateShape.js';
import { clinicActions, giveTreatmentsTheirActions, nameNewActions } from './ownActions.js';
import { NOTE } from '../clinical/catalogue.js';
import { startTeam } from '../treatments/team.js';
import { cleanFormData, definitionSchema, installmentPlan, type Definition } from './definition.js';
import { acceptOffer, offerVersion } from './offers.js';
import { answerErrors, defaultLevel, levelFor, levelTerms, listPrice, planOf, planTerms, pricingErrors } from './pricing.js';
import { MAX_QUANTITY, pricedAt, quantityFor, unitOf } from './unitPrice.js';
import { createTask } from '../tasks/tasks.js';
import { chargeAfterContract } from '../payments/contractCharge.js';
import { insertPlan, parsePlan } from '../payments/plans.js';
import { linkRefErrors } from './links.js';
import { applyChoice, differenceOf } from '../payments/insuranceChoice.js';
import { freezeCover, patientCover, type TreatmentCover } from '../payments/patientCover.js';
import { cancelWaitingClaim, openClaim } from '../payments/claims.js';
import { oncePerRequest, requestKeyField } from '../system/requestKeys.js';

/**
 * A stored definition with today's defaults filled in (levels, extras, shares added after it was
 * saved); a definition that no longer parses is returned as stored, so the page can still show it.
 */
export function readDefinition(json: unknown): Definition {
    const raw = readJson<Definition>(json, null as unknown as Definition);
    const parsed = definitionSchema.safeParse(raw);
    return parsed.success ? parsed.data : raw;
}

/** The plan shown before anything is chosen: the default level's price with its plan. */
function previewPlan(d: Definition) {
    return installmentPlan(listPrice(d.pricing), planOf(defaultLevel(d.pricing), d.installments));
}

export async function listServices(clinicId: number) {
    const rows = await db()
        .selectFrom('services as s')
        .leftJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['s.id', 's.code', 's.name', 's.category', 's.category_id', 's.summary', 's.is_active', 's.sort', 'v.version_no as published_no', 'v.definition'])
        .where('s.clinic_id', '=', clinicId)
        .orderBy('s.sort')
        .orderBy('s.name')
        .execute();
    const drafts = await db().selectFrom('service_versions').select('service_id').where('clinic_id', '=', clinicId).where('status', '=', 'draft').execute();
    return rows.map(({ definition, ...r }) => {
        const d = definition ? readDefinition(definition) : null;
        return { ...r, is_active: !!r.is_active, has_draft: drafts.some((x) => x.service_id === r.id), price: d?.pricing ? listPrice(d.pricing) : null, levels: d?.pricing?.levels?.length ?? 0, process: d?.process ?? null };
    });
}

async function validateRefs(clinicId: number, serviceId: number, d: Definition): Promise<Record<string, string>> {
    const errors: Record<string, string> = {};
    const proc = await db().selectFrom('process_definitions').select(['current_version_id', 'service_id']).where('clinic_id', '=', clinicId).where('code', '=', d.process).executeTakeFirst();
    if (!proc) errors.process = 'این مسیر درمان وجود ندارد.';
    // A treatment runs its own path (decisions/0287); another's is copied with «کپی از مسیر درمان دیگر».
    else if (proc.service_id !== null && proc.service_id !== serviceId) errors.process = 'این مسیر درمان مال درمان دیگری است.';
    else if (!proc.current_version_id) errors.process = 'مسیر این درمان هنوز فعال نشده است؛ در سازندهٔ مسیر درمان ذخیره‌اش کنید.';
    if (hasSessions(d)) Object.assign(errors, await sessionErrors(clinicId, serviceId, d));
    if (d.appointment_types.length) {
        const types = await db().selectFrom('appointment_types').select('code').where('clinic_id', '=', clinicId).where('code', 'in', d.appointment_types).execute();
        d.appointment_types.forEach((c, i) => {
            if (!types.some((t) => t.code === c)) errors[`appointment_types.${i}`] = 'این نوع نوبت تعریف نشده است.';
        });
    }
    const keys = new Set<string>();
    d.fields.forEach((f, i) => {
        if (keys.has(f.key)) errors[`fields.${i}.key`] = 'کلید فیلد تکراری است.';
        keys.add(f.key);
    });
    // A form adds only the treatment's own actions (decisions/0288); a version made before them, the catalogue's.
    const offered = d.own_actions ?? (await currentCatalogue(db(), clinicId)).definition.actions;
    // A form belongs to one of the treatment's own visits or the general ones it lists (decisions/0287).
    const own = await db().selectFrom('appointment_types').select('code').where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).execute();
    const visits = [...own.map((t) => t.code), ...d.appointment_types, ...visitSessions(d.sessions ?? []).map((x) => x.visit)];
    Object.assign(errors, templateVisitErrors(d.session_templates, new Set(visits)));
    return { ...errors, ...pricingErrors(d.pricing, await pricingRefs(clinicId)), ...answerErrors(d.pricing, d.fields), ...(await linkRefErrors(clinicId, d, visits)), ...templateRefErrors(d.session_templates, offered) };
}

/**
 * What a session list still lacks (decisions/0296): a session at all, and visits that are the treatment's own or
 * general. Every treatment is one list since decisions/0315, so there is no single-session limit. No side effects.
 */
async function sessionErrors(clinicId: number, serviceId: number, d: Definition): Promise<Record<string, string>> {
    const sessions = d.sessions ?? [];
    const errors: Record<string, string> = {};
    if (!sessions.length) errors.sessions = 'دست‌کم یک جلسه لازم است.';
    sessions.forEach((s, i) => {
        if (s.lab && !d.lab.works.some((w) => w.key === s.lab!.work)) errors[`sessions.${i}.lab.work`] = 'این کار لابراتوار در «کارهای لابراتواری» این درمان نیست.';
    });
    return { ...errors, ...(await sessionVisitErrors(clinicId, serviceId, sessions)) };
}

/** What the price items may point to: the clinic's visit types, stock items and offered clinical actions. */
async function pricingRefs(clinicId: number) {
    const [types, items, actions] = await Promise.all([
        db().selectFrom('appointment_types').select('code').where('clinic_id', '=', clinicId).execute(),
        db().selectFrom('inventory_items').select('id').where('clinic_id', '=', clinicId).where('is_active', '=', 1).execute(),
        clinicActions(db(), clinicId),
    ]);
    return {
        appointmentTypes: new Set(types.map((t) => t.code)),
        itemIds: new Set(items.map((i) => i.id)),
        actions: new Set(actions.filter((a) => a.enabled).map((a) => a.code)),
    };
}

export async function serviceDetail(clinicId: number, id: number) {
    const s = await db().selectFrom('services').selectAll().where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    const versions = await db().selectFrom('service_versions').select(['id', 'version_no', 'status', 'published_at', 'definition']).where('service_id', '=', id).orderBy('version_no', 'desc').execute();
    const draft = versions.find((v) => v.status === 'draft');
    const current = versions.find((v) => v.id === s.current_version_id);
    const stored = (draft ?? current)?.definition;
    const definition = stored ? readDefinition(stored) : (null as unknown as Definition);
    const { mode, losses } = await pathState(clinicId, id, definition);
    return {
        service: { id: s.id, code: s.code, name: s.name, category: s.category, category_id: s.category_id, summary: s.summary, is_active: !!s.is_active, current_version_id: s.current_version_id },
        versions: versions.map((v) => ({ id: v.id, version_no: v.version_no, status: v.status, published_at: v.published_at })),
        draft_id: draft?.id ?? null,
        definition,
        // Not `errors`: that prop is Inertia's validation errors of the last request, and a page prop of the
        // same name would hide them, so a failed save of an appointment type on this page showed nothing.
        draft_errors: draft && definition ? await validateRefs(clinicId, id, definition) : {},
        plan: definition ? previewPlan(definition) : [],
        // «N تغییر منتشرنشده» on the page's bar (decisions/0301); null when it was never published.
        changes: unpublishedChanges(current ? readDefinition(current.definition) : null, draft ? definition : null),
        path_mode: mode,
        // What «ساختن دوباره از مرحله‌ها» would drop of a hand-made path (decisions/0318); empty when generated.
        path_losses: losses,
        conditions: await conditionsView(clinicId, id, mode),
    };
}

/**
 * Whether the treatment's path follows its sessions («generated») or was made beyond them by hand («custom»,
 * «مسیر سفارشی»), decisions/0296, and for a custom one what regenerating it from its list would drop (decisions/0318).
 * A version before sessions reads as custom. No side effects.
 */
async function pathState(clinicId: number, serviceId: number, definition: Definition | null): Promise<{ mode: 'generated' | 'custom'; losses: StageLoss[] }> {
    if (!definition || !hasSessions(definition)) return { mode: 'custom', losses: [] };
    const own = await ownPathOf(db(), clinicId, serviceId);
    const v = own?.current_version_id ? await db().selectFrom('process_versions').select('graph').where('id', '=', own.current_version_id).executeTakeFirst() : undefined;
    const parsed = v ? graphSchema.safeParse(readJson(v.graph, null)) : null;
    const graph = parsed?.success ? parsed.data : null;
    if (pathFollowsSessions(graph)) return { mode: 'generated', losses: [] };
    return { mode: 'custom', losses: graph ? pathLosses(graph) : [] };
}

const metaSchema = z.object({
    /**
     * Made from the name when absent (decisions/0301: nobody types a code); a caller that already has one (the
     * starter, imports, tests) may still pass it.
     */
    code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'فقط حروف کوچک انگلیسی، عدد و _').optional(),
    name: z.string().trim().min(2).max(120),
    category: z.enum(Object.keys(BRANCHES) as [Branch, ...Branch[]]).default('ortho'),
    /** Its place in «درخت درمان» (decisions/0207); without one it goes under the branch's top category. */
    category_id: z.coerce.number().int().positive().nullable().optional(),
    summary: z.string().trim().max(300).nullable().optional(),
});

/** What a new treatment starts from: its first draft, and a hand-made path to keep («مسیر سفارشی»), else none. */
export interface NewTreatment {
    definition: NewDefinition;
    /** A copied or category path its sessions cannot express, booking the new treatment's `new_…` visits. */
    path: Graph | null;
    /** The treatment copied, whose advice comes too (decisions/0296), and the source's visit code by the copy's `new_…` code. */
    copiedFrom: { id: number; visits: Map<string, string> } | null;
}

/**
 * «کپی تنظیمات از…» (decisions/0241, owner's ask 2026-11-07; decisions/0296): a new treatment's first draft from
 * another treatment's current published version: price and installments, start questions, its own actions, its
 * sessions with their open actions and starting values, team, letters, lab works and documents. Every visit the
 * source owns becomes a new visit of the copy (the critique's bug: the copy booked the source's visits), and a
 * hand-made path is kept, booking the new ones; its advice comes with it (`createService`). Its contract layers,
 * coverage rows and default brands live outside the definition and are never copied. Throws 422 `copy_from` for a
 * treatment the clinic does not have or one never published. No side effects.
 */
export async function copyDefinitionFrom(clinicId: number, sourceId: number): Promise<NewTreatment> {
    const source = await db()
        .selectFrom('services as s')
        .leftJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['s.id', 'v.definition'])
        .where('s.id', '=', sourceId)
        .where('s.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!source) throw ValidationError.of('copy_from', 'درمان مبدأ در این مطب نیست.');
    if (!source.definition) throw ValidationError.of('copy_from', 'درمان مبدأ هنوز فعال نشده است؛ اول آن را فعال کنید.');
    const d = parse(definitionSchema, readDefinition(source.definition));
    const own = new Set((await db().selectFrom('appointment_types').select('code').where('clinic_id', '=', clinicId).where('service_id', '=', sourceId).execute()).map((t) => t.code));
    const adopted = await adoptSessions(clinicId, d.sessions, await ownGraph(clinicId, sourceId));
    const before = d.sessions?.length ? d.sessions : adopted.sessions;
    // The copy's `new_…` visit → the source's visit it stands for (renamed back for its lab works and advice).
    const visits = new Map(adopted.sessions.map((x, i) => [x.visit, before[i]?.visit ?? x.visit] as const).filter(([fresh, old]) => fresh !== old));
    const toFresh = new Map([...visits].map(([fresh, old]) => [old, fresh]));
    const lab = { ...d.lab, works: d.lab.works.map((w) => ({ ...w, order_after: w.order_after.map((c) => toFresh.get(c) ?? c) })) };
    return {
        definition: { ...d, process: null, lab, shape: undefined, sessions: adopted.sessions, appointment_types: d.appointment_types.filter((c) => !own.has(c)), visit_actions: {} },
        path: adopted.custom,
        copiedFrom: { id: sourceId, visits },
    };
}

/** A treatment's own path's published map, or null. No side effects. */
async function ownGraph(clinicId: number, serviceId: number): Promise<Graph | null> {
    const path = await ownPathOf(db(), clinicId, serviceId);
    const v = path?.current_version_id ? await db().selectFrom('process_versions').select('graph').where('id', '=', path.current_version_id).executeTakeFirst() : undefined;
    const graph = v ? graphSchema.safeParse(readJson(v.graph, null)) : null;
    return graph?.success ? graph.data : null;
}

/**
 * What a new treatment made in a category starts from (decisions/0231 → 0296): the sessions of the category's
 * default path, every visit another treatment owns made the new treatment's own and the path kept when it is
 * hand-made; with no default path, one session named after it (which loops until ended, decisions/0315). No side effects.
 */
export async function startingTreatment(clinicId: number, name: string, process: string | null): Promise<NewTreatment> {
    const p = process ? await db().selectFrom('process_definitions').select(['service_id', 'current_version_id']).where('clinic_id', '=', clinicId).where('code', '=', process).executeTakeFirst() : undefined;
    const v = p?.current_version_id ? await db().selectFrom('process_versions').select('graph').where('id', '=', p.current_version_id).executeTakeFirst() : undefined;
    const graph = v ? graphSchema.safeParse(readJson(v.graph, null)) : null;
    const adopted = graph?.success ? await adoptSessions(clinicId, undefined, graph.data) : { sessions: [], custom: null };
    const sessions = adopted.sessions.length ? adopted.sessions : [{ visit: 'new_1', name: name.slice(0, 80), repeat: 1 as const, gap: null, open: null, defaults: {}, duration_min: 30 }];
    const definition = parse(definitionSchema, { fields: [], documents: [], pricing: { base: 0 }, installments: { prepay_percent: 100, count: 0, spacing_days: 30 }, process: 'fresh', sessions });
    return { definition: { ...definition, process: null }, path: adopted.custom, copiedFrom: null };
}

/**
 * Add a treatment with its first draft (decisions/0296): its sessions' visits are made as its own, its own path is
 * made and published (the sessions' path, or the kept hand-made one), and a copy brings its source's advice.
 * Inputs: the meta (name, category, place, summary; a code only from callers that have one, else made from the name,
 * decisions/0301) and what it starts from (`copyDefinitionFrom` or `startingTreatment`). Throws 422 `code` when a
 * given code is taken. Side effect: audit `service.created` (`copied_from` when it
 * was).
 */
export async function createService(user: AuthUser, input: unknown, start: NewTreatment): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const parsed = parse(metaSchema, input);
    const d = parse(definitionSchema, { ...start.definition, shape: undefined, process: 'fresh' });
    const used = new Set((await db().selectFrom('services').select('code').where('clinic_id', '=', clinicId).execute()).map((s) => s.code));
    if (parsed.code && used.has(parsed.code)) throw ValidationError.of('code', 'این کد قبلاً استفاده شده است.');
    const m = { ...parsed, code: parsed.code ?? serviceCodeFor(parsed.name, used) };
    return transaction(async (tx) => {
        const r = await tx.insertInto('services').values({ clinic_id: clinicId, code: m.code, name: m.name, category: m.category, summary: m.summary ?? null }).executeTakeFirstOrThrow();
        const id = Number(r.insertId);
        await placeService(tx, clinicId, id, m.category_id ?? (await rootCategoryFor(tx, clinicId, m.category)));
        const { definition, renamed } = await ensureSessionVisits(tx, clinicId, { id, code: m.code }, d);
        const process = await makeOwnPath(tx, clinicId, { id, code: m.code, name: m.name }, pathSessions(definition.sessions ?? []), await conditionsFor(tx, clinicId, definition), start.path ? renamePathVisits(start.path, renamed) : null, user.id);
        await tx.insertInto('service_versions').values({ clinic_id: clinicId, service_id: id, version_no: 1, status: 'draft', definition: toJson({ ...definition, process }), created_by: user.id }).execute();
        if (start.copiedFrom) await copyAdvice(tx, clinicId, start.copiedFrom.id, id, new Map([...start.copiedFrom.visits].map(([fresh, old]) => [old, renamed.get(fresh) ?? fresh])));
        await audit('service.created', { type: 'service', id }, { code: m.code, ...(start.copiedFrom ? { copied_from: start.copiedFrom.id } : {}) }, tx);
        // Made from scratch it owns its branch's actions; copied, it already holds the other's (decisions/0288).
        await giveTreatmentsTheirActions(tx, clinicId);
        return id;
    });
}

/** A new treatment's first definition; its path is made with it (decisions/0296), so it names none yet. */
export type NewDefinition = Omit<Definition, 'process'> & { process?: string | null };

/**
 * Change a treatment's name, summary, active state and place in «درخت درمان». The branch follows the
 * category (decisions/0207); a request with only a branch, from before the tree, puts it under that
 * branch's top category. Throws 404 for another clinic's service or category. Side effect: audit
 * `service.updated`.
 */
export async function updateServiceMeta(user: AuthUser, id: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const m = parse(metaSchema.omit({ code: true }).extend({ is_active: z.boolean().optional() }), input);
    await transaction(async (tx) => {
        const r = await tx
            .updateTable('services')
            .set({ name: m.name, summary: m.summary ?? null, ...(m.is_active === undefined ? {} : { is_active: m.is_active ? 1 : 0 }), updated_at: new Date() })
            .where('id', '=', id)
            .where('clinic_id', '=', clinicId)
            .executeTakeFirst();
        if (!Number(r.numUpdatedRows)) throw new HttpError(404);
        await placeService(tx, clinicId, id, m.category_id ?? (await rootCategoryFor(tx, clinicId, m.category)));
        await audit('service.updated', { type: 'service', id }, { category: m.category_id ?? null }, tx);
    });
}

/**
 * Save a treatment's draft definition, making the draft on the first save; actions added on the page get
 * free codes first (decisions/0288). Result: what the draft still lacks (unknown visits, path, actions…),
 * shown on the page. Throws HttpError 404 (another clinic's treatment) and the shape's field errors. No audit:
 * only publishing changes what treatments use.
 */
export async function saveServiceDraft(user: AuthUser, id: number, input: unknown): Promise<Record<string, string>> {
    const clinicId = user.clinic!.clinicId;
    const s = await db().selectFrom('services').select('id').where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s) throw new HttpError(404);
    // Actions added on the page get their codes here, never typed (decisions/0288).
    // The retired shape (decisions/0315) is never written again, whatever an old page sends.
    const named = { ...parse(definitionSchema, await nameNewActions(db(), clinicId, input)), shape: undefined };
    const service = await db().selectFrom('services').select(['id', 'code']).where('id', '=', id).executeTakeFirstOrThrow();
    let d = named;
    await transaction(async (tx) => {
        // Sessions the page added get their visits, never typed; open lists keep to the treatment's actions (decisions/0296).
        if (hasSessions(named)) {
            d = (await ensureSessionVisits(tx, clinicId, service, { ...named, sessions: sessionsWithActions(named.sessions ?? [], named.own_actions ?? [{ code: NOTE, label: 'یادداشت', enabled: true, fields: [] }]) })).definition;
            // The list places the lab works and holds the visits after them (decisions/0317); an order a caller still
            // gives the old way («سفارش بعد از» on the work) becomes a row first, so nothing it said is lost.
            const types = await tx.selectFrom('appointment_types').select(['code', 'needs_lab']).where('clinic_id', '=', clinicId).execute();
            const rows = withLabRows(d.sessions ?? [], d.lab, (v) => !!types.find((t) => t.code === v)?.needs_lab);
            d = { ...d, sessions: rows, lab: labPlacedBySteps(rows, d.lab) };
            await holdVisitsForLab(tx, clinicId, id, d.sessions ?? []);
        }
        const draft = await tx.selectFrom('service_versions').select('id').where('service_id', '=', id).where('status', '=', 'draft').forUpdate().executeTakeFirst();
        if (draft) await tx.updateTable('service_versions').set({ definition: toJson(d) }).where('id', '=', draft.id).execute();
        else {
            const last = await tx.selectFrom('service_versions').select((eb) => eb.fn.max('version_no').as('n')).where('service_id', '=', id).executeTakeFirst();
            await tx.insertInto('service_versions').values({ clinic_id: clinicId, service_id: id, version_no: Number(last?.n ?? 0) + 1, status: 'draft', definition: toJson(d), created_by: user.id }).execute();
        }
    });
    return validateRefs(clinicId, id, d);
}

export async function publishService(user: AuthUser, id: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const draft = await tx.selectFrom('service_versions').selectAll().where('service_id', '=', id).where('clinic_id', '=', clinicId).where('status', '=', 'draft').forUpdate().executeTakeFirst();
        if (!draft) throw ValidationError.of('draft', 'پیش‌نویسی برای ذخیره نیست.');
        // The retired shape (decisions/0315) is dropped from the published version.
        const { rebuild_path: rebuild, shape: _retired, ...d } = parse(definitionSchema, readJson(draft.definition, null));
        const errors = await validateRefs(clinicId, id, d);
        if (Object.keys(errors).length) throw new ValidationError(errors);
        // The path follows the sessions unless it was edited by hand in the builder (decisions/0296).
        // …with its conditions: the clinic's defaults it keeps and its own (decisions/0297).
        if (hasSessions(d)) await publishSessionPath(tx, user.id, clinicId, id, pathSessions(d.sessions ?? []), await conditionsFor(tx, clinicId, d), !!rebuild);
        await tx.updateTable('service_versions').set({ status: 'retired' }).where('service_id', '=', id).where('status', '=', 'published').execute();
        await tx.updateTable('service_versions').set({ status: 'published', definition: toJson(d), published_by: user.id, published_at: new Date() }).where('id', '=', draft.id).execute();
        await tx.updateTable('services').set({ current_version_id: draft.id, updated_at: new Date() }).where('id', '=', id).execute();
        await audit('service.published', { type: 'service', id }, { version: draft.version_no }, tx);
    });
}

/** Services a treatment can start with: active, published, with their form. */
export async function startableServices(clinicId: number) {
    const rows = await db()
        .selectFrom('services as s')
        .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['s.id', 's.code', 's.name', 's.summary', 's.category', 'v.definition'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_active', '=', 1)
        .orderBy('s.sort')
        .orderBy('s.name')
        .execute();
    return rows.map((r) => {
        const d = readDefinition(r.definition);
        const { levels, extras, default_level } = d.pricing;
        return {
            id: r.id, name: r.name, summary: r.summary, fields: d.fields,
            // Starting it turns a consultee into a patient, so «شروع درمان» asks for the full file (decisions/0135).
            makes_patient: r.code !== CONSULTATION_SERVICE,
            // Which bundle it goes to (decisions/0199): its own periodic one, or the open general one.
            bundle_kind: bundleKindFor(r), documents: d.documents, price: listPrice(d.pricing), plan: previewPlan(d),
            // «تیم درمان» (decisions/0202): the roles «درمان جدید» asks a person for.
            team: d.team.map((t) => ({ code: t.code, label: t.label, specialty: t.specialty ?? null })),
            // What an offer picks from (decisions/0132): names, prices and what each level includes.
            // The installment form «شروع درمان» starts from without an offer: the default level's plan (decisions/0133).
            terms: planTerms(planOf(defaultLevel(d.pricing), d.installments)),
            // Each level's own terms, so the form follows the level the start answers pick (decisions/0295).
            // Each level's unit (decisions/0304), so the form shows «۳ دندان × فی» as the teeth are typed.
            pricing: { unit: unitOf(d.pricing), levels: levels.map((l) => ({ key: l.key, label: l.label, amount: l.amount, unit: unitOf(d.pricing, l), included: l.included, answers: l.answers, terms: levelTerms(d.pricing, d.installments, l.key) })), extras: extras.map((x) => ({ key: x.key, label: x.label, amount: x.amount })), default_level },
        };
    });
}

const startSchema = z.object({
    service_id: z.coerce.number().int().positive(),
    clinician_id: z.coerce.number().int().positive().nullable().optional(),
    form: z.record(z.unknown()).default({}),
    /** The offer whose prices the treatment keeps (decisions/0132); none for a treatment priced later. */
    offer_id: z.coerce.number().int().positive().nullish(),
    /**
     * The installment plan agreed for this patient (decisions/0133): the down payment, split, spacing
     * and first due date of payments/plans.ts; title and total come from the treatment. None when the
     * treatment is not priced or the desk records the plan later.
     */
    plan: z.record(z.unknown()).nullish(),
    /** «تشکیل پرونده کامل»: the national code of a record that has none yet (decisions/0135). */
    national_code: z.string().trim().max(20).nullish(),
    /** «تیم درمان» (decisions/0202): who fills each of the service's roles, by role code; the lead defaults to `clinician_id`. */
    team: z.record(z.unknown()).nullish(),
    /** «با بیمه» or «بدون بیمه» (decisions/0224): needed when the price is above the tariff and the patient chooses. */
    insurance: z.enum(['with', 'without']).nullish(),
    /** Which of the patient's policies covers it (decisions/0225); none: the one that pays the most. */
    insurer_id: z.coerce.number().int().min(0).nullish().transform((v) => v || null),
    /** The form's request key (decisions/0261): a second click returns the treatment the first one started. */
    request_key: requestKeyField,
    /** «با مبلغ صفر شروع شود»: the desk saw that this treatment is priced at nothing and meant it (decisions/0295). */
    zero_price_ok: z.boolean().optional(),
    /** Units of a per-tooth or per-arch price where the teeth do not give them (decisions/0304); counted from the teeth otherwise. */
    quantity: z.coerce.number().int().min(1).max(MAX_QUANTITY).nullish(),
});

/** How a start is asked for: the desk's form must confirm a zero price; other callers (imports, tests) need not. */
export interface StartOptions { askZeroPrice?: boolean }

/**
 * A treatment priced at nothing starts only once the desk confirmed it (decisions/0295): the starter set publishes
 * treatments at price 0 and «درمان جدید» used to start them silently, so a patient's orthodontics could begin at
 * 0 rials. A consultation is exempt: a free consultation is common (decided by the development team under the owner's
 * go 2026-11-09; to review). Throws ValidationError on `zero_price_ok`.
 */
function checkZeroPrice(total: number, serviceCode: string, confirmed: boolean | undefined): void {
    if (total > 0 || serviceCode === CONSULTATION_SERVICE || confirmed) return;
    throw ValidationError.of('zero_price_ok', 'این درمان قیمت ندارد و با صفر ریال شروع می‌شود. اگر درست است، «شروع با مبلغ صفر» را تأیید کنید؛ وگرنه اول قیمت درمان را بگذارید.');
}

/**
 * Start a treatment: pin the service version (the offer's when it starts from one, else the current
 * one), freeze the offer's prices on it, then run its process (its current published version).
 * Everything is one transaction; with the form's `request_key` a repeated submit returns the first
 * treatment's id instead of starting a second (decisions/0261). Result: the treatment's id.
 * Errors: 404 another clinic's patient; 422 an inactive service, a bad doctor, offer, form or plan, or (with
 * `opts.askZeroPrice`, the desk's form) a zero price not confirmed with `zero_price_ok`.
 * Side effects: the plan's charge and its invoice, the insurer's claim, the process's first stage, the
 * patient's leads about it closed, a file number; audit `treatment.started`.
 */
export async function startTreatment(user: AuthUser, patientId: number, input: unknown, opts: StartOptions = {}): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const i = parse(startSchema, input);
    const patient = await db().selectFrom('patients').select('id').where('id', '=', patientId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!patient) throw new HttpError(404);
    const s = await db().selectFrom('services').select(['id', 'code', 'name', 'category', 'current_version_id', 'is_active']).where('id', '=', i.service_id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!s?.current_version_id || !s.is_active) throw ValidationError.of('service_id', 'این خدمت فعال نیست.');
    if (i.clinician_id) {
        const c = await db().selectFrom('staff').select('id').where('id', '=', i.clinician_id).where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).executeTakeFirst();
        if (!c) throw ValidationError.of('clinician_id', 'پزشک انتخاب‌شده معتبر نیست.');
    }
    const fromOffer = i.offer_id ? await offerVersion(clinicId, patientId, i.offer_id) : null;
    const versionId = fromOffer?.versionId ?? s.current_version_id;
    const v = await db().selectFrom('service_versions').select('definition').where('id', '=', versionId).where('service_id', '=', s.id).executeTakeFirst();
    if (!v) throw ValidationError.of('offer_id', 'این پیشنهاد برای این خدمت نیست.');
    const def = readDefinition(v.definition);
    // The offer's level answers its questions in the form (e.g. «نوع براکت»), so they are not asked twice
    // (decisions/0186); the offer's teeth fill a «دندان‌ها» field the desk left empty (decisions/0190).
    const offered = def.pricing.levels.find((l) => l.key === fromOffer?.level);
    const teeth = fromOffer?.teeth && def.fields.some((f) => f.key === 'teeth') && !i.form.teeth ? { teeth: fromOffer.teeth } : {};
    const { data, errors } = cleanFormData(def, { ...i.form, ...teeth, ...offered?.answers });
    if (Object.keys(errors).length) throw new ValidationError(errors);
    const proc = await db().selectFrom('process_definitions').select('current_version_id').where('clinic_id', '=', clinicId).where('code', '=', def.process).executeTakeFirst();
    if (!proc?.current_version_id) throw ValidationError.of('service_id', 'مسیر درمان این خدمت فعال نشده است.');
    const awaitingContract = await chargeAfterContract(clinicId, s.id);
    // Without an offer, the form's answers pick the level (decisions/0186), else the default level; the offer's own
    // level and units win. A per-tooth price counts the treatment's teeth (decisions/0304).
    const teethList = teethOf(data.teeth);
    const matched = levelFor(def.pricing, data);
    const priced = fromOffer ? pricedAt(def.pricing, def.pricing.levels.find((l) => l.key === fromOffer.level), fromOffer.quantity) : pricedAt(def.pricing, matched, quantityFor(unitOf(def.pricing, matched), teethList, i.quantity));
    return oncePerRequest(clinicId, 'treatment.start', i.request_key, async (tx) => {
        if (i.national_code) await fillNationalCode(tx, clinicId, patientId, i.national_code);
        const treatmentId = await insertTreatment(tx, starterOf(user), patientId, { service: s, versionId, def, data, teeth: teethList, quantity: priced.quantity, clinicianId: i.clinician_id ?? null, team: i.team, bundleId: null });
        let total = priced.amount;
        let level = matched?.key ?? null;
        if (i.offer_id) {
            const price = await acceptOffer(tx, { clinicId, patientId, serviceId: s.id, treatmentId }, i.offer_id);
            await tx.updateTable('patient_treatments').set({ offer_id: i.offer_id, price: toJson(price) }).where('id', '=', treatmentId).execute();
            total = price.total;
            level = price.level;
        }
        if (opts.askZeroPrice) checkZeroPrice(total, s.code, i.zero_price_ok);
        const cover = await coverTreatment(tx, { clinicId, patientId, treatmentId, serviceId: s.id, actor: user.id }, { total, level, quantity: priced.quantity, insurance: i.insurance ?? null, insurerId: i.insurer_id }, awaitingContract);
        const patientTotal = cover ? cover.split.franchise + cover.split.remainder : total;
        // The priced level's terms fill what the desk left out, so a plan follows the level it is priced at (decisions/0295).
        if (i.plan && patientTotal > 0) await startPlan(tx, { clinicId, patientId, userId: user.id, treatmentId }, { ...levelTerms(def.pricing, def.installments, level), ...i.plan, title: planTitle(s.name, def, level), total: patientTotal }, awaitingContract || differenceOf(cover) > 0);
        // A treatment started alone is a one-row activation of the patient's treatment file (decisions/0298, 0305).
        await recordSingleRow(tx, { clinicId, treatmentId, total, level, cover, userId: user.id });
        // …and like the file's «شروع» it takes a paid consultation's fee off once, when `consult.fee_credit` is on (decisions/0308).
        if (s.code !== CONSULTATION_SERVICE) await creditConsultFees(tx, { clinicId, patientId, treatmentId, actor: user.id });
        await launchTreatment(tx, starterOf(user), patientId, { treatmentId, service: s, processVersionId: proc.current_version_id! });
        return treatmentId;
    });
}

/**
 * Who starts a treatment: a signed-in person, or the process engine on the way through a «درمان همراه» stage
 * (decisions/0312), whose actor is the person who completed the stage before it, or nobody (the worker).
 */
export interface Starter { clinicId: number; userId: number | null }

/** The starter a signed-in person is. Pure. */
export const starterOf = (user: AuthUser): Starter => ({ clinicId: user.clinic!.clinicId, userId: user.id });

/** A treatment about to be inserted: its service and pinned version, checked answers, teeth, doctor and bundle. */
export interface TreatmentToInsert {
    service: { id: number; code: string; name: string; category: string };
    versionId: number;
    def: Definition;
    data: Record<string, unknown>;
    /** FDI teeth it works on (decisions/0298); empty when it names none. */
    teeth: number[];
    /** Units its price counts (decisions/0304); one when absent («کل درمان»). */
    quantity?: number;
    clinicianId: number | null;
    team?: unknown;
    /** The treatment plan it is a row of; null: the bundle its kind picks (decisions/0199). */
    bundleId: number | null;
}

/**
 * Insert one treatment in the caller's transaction: the row with its teeth, its care team (the lead becomes the
 * treatment's doctor, decisions/0202) and its bundle: the given plan, else orthodontics' own periodic bundle or the
 * patient's open general one (decisions/0199). Result: the treatment's id. Errors: 422 from the team's picks.
 * No audit here: launchTreatment writes `treatment.started` once the money and process are set.
 */
export async function insertTreatment(tx: Tx, starter: Starter, patientId: number, t: TreatmentToInsert): Promise<number> {
    const { clinicId, userId } = starter;
    const r = await tx
        .insertInto('patient_treatments')
        .values({ clinic_id: clinicId, patient_id: patientId, service_id: t.service.id, service_version_id: t.versionId, clinician_id: t.clinicianId, form_data: toJson(t.data), teeth: toJson(t.teeth), quantity: t.quantity ?? 1, created_by: userId })
        .executeTakeFirstOrThrow();
    const treatmentId = Number(r.insertId);
    const lead = await startTeam(tx, { clinicId, treatmentId, roles: t.def.team, picks: t.team, doctorId: t.clinicianId, userId });
    if (lead !== t.clinicianId) await tx.updateTable('patient_treatments').set({ clinician_id: lead }).where('id', '=', treatmentId).execute();
    if (t.bundleId) await tx.updateTable('patient_treatments').set({ bundle_id: t.bundleId }).where('id', '=', treatmentId).execute();
    else await placeInBundle(tx, { clinicId, patientId, treatmentId, kind: bundleKindFor(t.service) });
    return treatmentId;
}

/**
 * The patient's insurance on one treatment, in the caller's transaction: the cover of the chosen (or best) policy at
 * this price and level, frozen on the treatment (decisions/0213) and claimed from the insurer, waiting for the
 * contract when the patient's charge waits for it (decisions/0214); the desk may give it without insurance, and
 * above the tariff the patient's choice is needed (decisions/0224). The insurer covers per unit of the price, within
 * its yearly limit (decisions/0304); an insurer that approves before treatment opens a «تأیید بیمه» task for reception.
 * Result: the cover, or null when none applies.
 * Errors: 422 on `insurer_id` (that policy does not cover it) or `insurance` (a choice is needed).
 */
export async function coverTreatment(tx: Tx, t: { clinicId: number; patientId: number; treatmentId: number; serviceId: number; actor: number }, p: { total: number; level: string | null; quantity?: number; insurance: 'with' | 'without' | null; insurerId: number | null }, awaitingContract: boolean): Promise<TreatmentCover | null> {
    const available = p.insurance === 'without' ? null : await patientCover(tx, t.clinicId, t.patientId, t.serviceId, p.total, p.level, p.insurerId, { quantity: p.quantity ?? 1 });
    if (p.insurerId && p.insurance !== 'without' && !available) throw ValidationError.of('insurer_id', 'این بیمه این درمان را پوشش نمی‌دهد.');
    const cover = applyChoice(available, p.insurance);
    await freezeCover(tx, t.clinicId, t.treatmentId, cover);
    await openClaim(tx, { clinicId: t.clinicId, patientId: t.patientId, treatmentId: t.treatmentId, actor: t.actor }, cover, awaitingContract || differenceOf(cover) > 0);
    if (cover?.needs_approval) await askInsurerApproval(tx, { ...t, insurer: cover.insurer });
    return cover;
}

/**
 * «تأیید بیمه» (decisions/0304): an insurer whose coverage says «نیاز به تأیید پیش از درمان» gets one reception task
 * per treatment to ask its approval before the work starts (`insurance_approval:<treatment>`, made once).
 */
async function askInsurerApproval(tx: Tx, t: { clinicId: number; patientId: number; treatmentId: number; serviceId: number; actor: number; insurer: string }): Promise<void> {
    const service = await tx.selectFrom('services').select('name').where('id', '=', t.serviceId).executeTakeFirst();
    await createTask({ clinicId: t.clinicId, title: `تأیید ${t.insurer} پیش از ${service?.name ?? 'درمان'}`, body: `${t.insurer} برای این درمان پیش از شروع کار تأیید می‌خواهد. تأیید را بگیرید و در پرونده ثبت کنید.`, category: 'records', patientId: t.patientId, role: 'reception', source: 'data', sourceRef: `insurance_approval:${t.treatmentId}`, link: `/patients/${t.patientId}?tab=t${t.treatmentId}`, createdBy: t.actor }, tx);
}

/**
 * Run a just-inserted treatment, in the caller's transaction, once its money is set: its process (current published
 * version) opens its first stage; another treatment than a consultation ends the enquiry about it (decisions/0112,
 * 0233) and makes the consultee a patient with a file number (decisions/0135). Side effects: audit and event
 * `treatment.started`.
 */
export async function launchTreatment(tx: Tx, starter: Starter, patientId: number, t: { treatmentId: number; service: { id: number; code: string }; processVersionId: number }): Promise<void> {
    const { clinicId, userId } = starter;
    await startInstance({ clinicId, versionId: t.processVersionId, patientId, treatmentId: t.treatmentId, actorId: userId }, tx);
    if (t.service.code !== CONSULTATION_SERVICE) {
        await closeLeadsOnTreatment(tx, clinicId, patientId, t.service.id, userId);
        await becomePatient(tx, clinicId, patientId);
    }
    await audit('treatment.started', { type: 'treatment', id: t.treatmentId }, { service: t.service.id, patient: patientId }, tx);
    await emit(tx, { clinicId, type: 'treatment.started', subjectId: t.treatmentId, patientId, payload: { service_code: t.service.code, service_id: t.service.id }, actorId: userId });
}

/** «ارتودنسی ثابت، سرامیکی»: the plan's title from the service and the level it is priced at (also a file's periodic row, decisions/0307). */
export function planTitle(service: string, def: Definition, level: string | null): string {
    const label = def.pricing.levels.find((l) => l.key === level)?.label;
    return (label ? `${service}، ${label}` : service).slice(0, 160);
}

/**
 * The treatment's installment plan, in startTreatment's transaction (decisions/0133). Its charge is
 * posted now, or, when the clinic charges after the contract (decisions/0171), on the contract's
 * signature. A file's orthodontic row starts its own the same way (treatments/periodicRows.ts, decisions/0307).
 * Errors: 422 on `plan.<field>`. Side effect: audit `plan.created`.
 */
export async function startPlan(tx: Tx, t: { clinicId: number; patientId: number; userId: number; treatmentId: number }, input: Record<string, unknown>, awaitingContract: boolean): Promise<void> {
    try {
        const v = parsePlan({ ...input, treatment_id: t.treatmentId });
        const plan = await insertPlan(tx, t, v, { awaitingContract });
        await audit('plan.created', { type: 'patient', id: t.patientId }, { plan: plan.id, total: v.total, installments: plan.installments, advance: plan.advance, treatment: t.treatmentId, awaiting_contract: awaitingContract }, tx);
    } catch (e) {
        // The plan's fields sit under `plan.` in the start form, beside the service's own fields.
        if (e instanceof ValidationError) throw new ValidationError(Object.fromEntries(Object.entries(e.errors).map(([k, m]) => [`plan.${k}`, m])));
        throw e;
    }
}

/**
 * Stop an active treatment with a reason. One transaction: the status, the insurer's waiting claim, the periodic
 * bundle, the process (its stages' tasks closed) and its visits cancelled. Errors: 404 another clinic's treatment;
 * 422 no reason, or the treatment is not active. Side effects: audit `treatment.stopped`, the `treatment.stopped`
 * event, which gives finance a settlement task when money is still open (decisions/0270).
 */
export async function stopTreatment(user: AuthUser, treatmentId: number, reason: string): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    if (!reason?.trim()) throw ValidationError.of('reason', 'دلیل توقف درمان را بنویسید.');
    await transaction(async (tx) => {
        const t = await tx.selectFrom('patient_treatments').select(['id', 'status', 'patient_id', 'service_id']).where('id', '=', treatmentId).where('clinic_id', '=', clinicId).forUpdate().executeTakeFirst();
        if (!t) throw new HttpError(404);
        if (t.status !== 'active') throw ValidationError.of('reason', 'این درمان فعال نیست.');
        await tx.updateTable('patient_treatments').set({ status: 'stopped', ended_at: new Date() }).where('id', '=', treatmentId).execute();
        await cancelWaitingClaim(tx, clinicId, treatmentId);
        await closeEndedPeriodic(tx, treatmentId);
        const insts = await tx.selectFrom('process_instances').select('id').where('treatment_id', '=', treatmentId).where('status', '=', 'active').execute();
        for (const x of insts) await cancelInstance(tx, x.id, user.id, reason.trim());
        await cancelInstanceAppointments(tx, clinicId, insts.map((x) => x.id), `توقف درمان: ${reason.trim()}`, user.id);
        // A stopped companion no longer holds the treatment that waited for it (decisions/0312).
        await freeParent(tx, treatmentId);
        // A colleague's referral this treatment was the work of is cancelled, and a waiting doctor hears (decisions/0313).
        await referralTreatmentEnded(tx, treatmentId, false, user.id);
        await audit('treatment.stopped', { type: 'treatment', id: treatmentId }, { reason: reason.trim() }, tx);
        // Finance settles what is left as a task (finance.settle, decisions/0270); the reason stays in the audit only.
        await emit(tx, { clinicId, type: 'treatment.stopped', subjectId: treatmentId, patientId: t.patient_id, payload: { service_id: t.service_id }, actorId: user.id });
    });
}
