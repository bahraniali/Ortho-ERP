/**
 * «جلسه‌های درمان» in the database (decisions/0296; the pure rules are in sessionShape.ts): the start-up move of
 * every treatment into a session list, the visits a session list needs, the path a list generates on publish,
 * and the copy of a treatment's sessions with visits of its own.
 *
 * Rules it guarantees:
 * - the move runs once per published version and draft (it skips one with a session list or a retired `shape`), in place, as 0287/0288
 *   did: a version's sessions only shape later sessions and bookings, running treatments keep their process
 *   version, and a visit form's own fields become an action with the form's recorded code, so a recorded session
 *   reads as before;
 * - a session's visit is the treatment's own (made here when the page added it, never typed) or a general one;
 *   never another treatment's;
 * - publishing a treatment whose path is the one its last list generated writes the new list's path as a new
 *   published version of its own path; a path edited by hand in the builder («مسیر سفارشی») is left alone until
 *   «ساختن مسیر از جلسه‌ها» (`rebuild_path`) asks for it;
 * - a copied treatment gets new visits for every visit another treatment owns, and its path books them.
 * Never: delete a visit type, a process or a version, or change a running process instance.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { checkGraph, graphSchema, type Graph } from '../bpms/graph.js';
import { templatesOf } from '../clinical/treatmentTemplates.js';
import { ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import { treatmentActionsOf } from './ownActions.js';
import { ownPathOf, pathContext } from './ownPath.js';
import { generatePath, hasSessions, isGeneratedPath, isVisit, visitsAfterLab, withLabRows, NEW_VISIT_PREFIX, samePath, sessionsFromGraph, upgradeToSessions, visitSessions, type PathCondition, type Session } from './sessionShape.js';

interface TypeRow { id: number; code: string; name: string; service_id: number | null; duration_min: number; sort: number }

/** The published graph of a process by code, else its newest draft; null when it has none readable. */
async function graphOf(conn: Conn, clinicId: number, code: string | undefined): Promise<Graph | null> {
    if (!code) return null;
    const p = await conn.selectFrom('process_definitions').select(['id', 'current_version_id']).where('clinic_id', '=', clinicId).where('code', '=', code).executeTakeFirst();
    if (!p) return null;
    const v = p.current_version_id
        ? await conn.selectFrom('process_versions').select('graph').where('id', '=', p.current_version_id).executeTakeFirst()
        : await conn.selectFrom('process_versions').select('graph').where('process_id', '=', p.id).orderBy('version_no', 'desc').executeTakeFirst();
    const parsed = graphSchema.safeParse(readJson(v?.graph, null));
    return parsed.success ? parsed.data : null;
}

/**
 * Move every treatment of the clinic into a session list (see the module's rules). Runs after the actions'
 * copy (ownActions.ts), so a version already owns its actions. Idempotent. Inputs: a connection (a transaction
 * when the caller just added treatments) and the clinic. Result: versions changed. No audit: it only files what
 * the treatments already held.
 */
export async function giveTreatmentsTheirSessions(conn: Conn, clinicId: number): Promise<number> {
    const [services, versions, types] = await Promise.all([
        conn.selectFrom('services').select(['id', 'current_version_id']).where('clinic_id', '=', clinicId).execute(),
        conn.selectFrom('service_versions').select(['id', 'service_id', 'status', 'definition']).where('clinic_id', '=', clinicId).where('status', 'in', ['draft', 'published']).execute(),
        conn.selectFrom('appointment_types').select(['code', 'name', 'service_id']).where('clinic_id', '=', clinicId).orderBy('sort').orderBy('id').execute(),
    ]);
    let changed = 0;
    for (const v of versions) {
        const s = services.find((x) => x.id === v.service_id);
        if (!s || (v.status === 'published' && v.id !== s.current_version_id)) continue;
        const def = readJson<Record<string, unknown>>(v.definition, {});
        // Moved before (a stored retired `shape`) or since (a session list): left as it is (decisions/0315).
        if (def.shape || hasSessions(def)) continue;
        const mine = treatmentActionsOf(def);
        const r = upgradeToSessions({
            own: mine.own ?? [],
            visitActions: mine.visits,
            forms: templatesOf(def),
            graph: await graphOf(conn, clinicId, typeof def.process === 'string' ? def.process : undefined),
            ownVisits: types.filter((t) => t.service_id === s.id),
        });
        const { session_templates: _forms, visit_actions: _open, ...rest } = def;
        await conn.updateTable('service_versions').set({ definition: toJson({ ...rest, sessions: r.sessions, ...(mine.own ? { own_actions: r.own_actions } : {}) }) }).where('id', '=', v.id).execute();
        changed++;
    }
    return changed + (await giveListsTheirLabRows(conn, clinicId));
}

/**
 * Give every session list a lab row for each place its lab works are ordered (decisions/0317): before, a work said
 * «سفارش بعد از» a visit and the visit's type said whether it waits for the lab; now the list says both. A row
 * waits when the visit after it waits for the lab. In place, like the move above (later sessions only; running
 * treatments keep their version). Idempotent (`withLabRows`). Result: versions changed. No audit.
 */
export async function giveListsTheirLabRows(conn: Conn, clinicId: number): Promise<number> {
    const [services, versions, types] = await Promise.all([
        conn.selectFrom('services').select(['id', 'current_version_id']).where('clinic_id', '=', clinicId).execute(),
        conn.selectFrom('service_versions').select(['id', 'service_id', 'status', 'definition']).where('clinic_id', '=', clinicId).where('status', 'in', ['draft', 'published']).execute(),
        conn.selectFrom('appointment_types').select(['code', 'needs_lab']).where('clinic_id', '=', clinicId).execute(),
    ]);
    const held = (visit: string | null) => !!types.find((t) => t.code === visit)?.needs_lab;
    let changed = 0;
    for (const v of versions) {
        const s = services.find((x) => x.id === v.service_id);
        if (!s || (v.status === 'published' && v.id !== s.current_version_id)) continue;
        const def = readJson<{ sessions?: Session[]; lab?: { enabled?: boolean; works?: Array<{ key: string; name: string; order_after?: string[] }> } }>(v.definition, {});
        if (!def.sessions || !def.lab?.enabled || !def.lab.works?.length) continue;
        const works = def.lab.works.map((w) => ({ key: w.key, name: w.name, order_after: w.order_after ?? [] }));
        const next = withLabRows(def.sessions, { works }, held);
        if (next.length === def.sessions.length) continue;
        await conn.updateTable('service_versions').set({ definition: toJson({ ...def, sessions: next }) }).where('id', '=', v.id).execute();
        changed++;
    }
    return changed;
}

/**
 * Hold or free the visits under the list's lab rows (decisions/0317): the treatment's own visit after a lab row that
 * waits is not booked online until the work is back (`needs_lab`, booking.ts), and one after a row that does not is
 * freed. A visit under no lab row, and every general visit, keep their own setting (e.g. an aligner delivery that
 * waits for ORTHO Lab's order). Applies at once, like a session's name (the type is the booking's record). No audit.
 */
export async function holdVisitsForLab(tx: Tx, clinicId: number, serviceId: number, sessions: Session[]): Promise<void> {
    const held = visitsAfterLab(sessions);
    if (!held.size) return;
    const types = await tx.selectFrom('appointment_types').select(['id', 'code', 'needs_lab']).where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).where('code', 'in', [...held.keys()]).execute();
    for (const t of types) {
        const want = held.get(t.code) ? 1 : 0;
        if (t.needs_lab !== want) await tx.updateTable('appointment_types').set({ needs_lab: want }).where('id', '=', t.id).execute();
    }
}

/** Run `giveTreatmentsTheirSessions` for every clinic, at start (decisions/0296). Result: versions changed. */
export async function giveEveryTreatmentItsSessions(): Promise<number> {
    const clinics = await db().selectFrom('clinics').select('id').execute();
    let changed = 0;
    for (const c of clinics) changed += await transaction((tx) => giveTreatmentsTheirSessions(tx, c.id));
    return changed;
}

/** A free visit code from the treatment's code: `<code>_<n>`, unique in the clinic. */
function freeVisitCode(base: string, used: Set<string>): string {
    const stem = base.slice(0, 34);
    let n = 1;
    while (used.has(`${stem}_${n}`)) n++;
    used.add(`${stem}_${n}`);
    return `${stem}_${n}`;
}

/** The new code of each renamed visit, applied to the sessions and the lab works' «سفارش بعد از». Pure. */
export function renameVisits<T extends { sessions?: Session[]; lab?: unknown }>(def: T, renamed: Map<string, string>): T {
    if (!renamed.size) return def;
    const as = (c: string) => renamed.get(c) ?? c;
    const lab = def.lab as { works?: Array<{ order_after?: string[] }> } | undefined;
    return {
        ...def,
        ...(def.sessions ? { sessions: def.sessions.map((s) => ({ ...s, visit: as(s.visit) })) } : {}),
        ...(lab?.works ? { lab: { ...lab, works: lab.works.map((w) => ({ ...w, order_after: (w.order_after ?? []).map(as) })) } } : {}),
    };
}

/**
 * The visits a session list needs (decisions/0296): a session the page added (`new_…`, or a code the clinic does
 * not have) gets a visit of the treatment's own named after it; an own visit takes the session's name and
 * duration (the type is the booking's record, so this applies at once, as the type editor's changes do). General
 * visits are only read. Inputs: the transaction, the clinic, the treatment and its definition. Result: the
 * definition with the visits' codes and without the page's durations, and the renames made. No audit (the caller
 * audits what it saves).
 */
export async function ensureSessionVisits<T extends { sessions?: Session[]; lab?: unknown }>(tx: Tx, clinicId: number, service: { id: number; code: string }, def: T): Promise<{ definition: T; renamed: Map<string, string> }> {
    if (!def.sessions) return { definition: def, renamed: new Map() };
    const types = (await tx.selectFrom('appointment_types').select(['id', 'code', 'name', 'service_id', 'duration_min', 'sort']).where('clinic_id', '=', clinicId).execute()) as TypeRow[];
    const used = new Set(types.map((t) => t.code));
    let sort = Math.max(0, ...types.map((t) => t.sort));
    const renamed = new Map<string, string>();
    // A «درمان همراه» session books no visit of this treatment (decisions/0312): it gets a `link_<n>` key, never a type.
    for (const s of visitSessions(def.sessions)) {
        const type = types.find((t) => t.code === s.visit);
        if (!type || s.visit.startsWith(NEW_VISIT_PREFIX)) {
            const code = freeVisitCode(service.code, used);
            await tx.insertInto('appointment_types').values({ clinic_id: clinicId, service_id: service.id, code, name: s.name.slice(0, 120), duration_min: s.duration_min ?? 30, sort: ++sort }).execute();
            renamed.set(s.visit, code);
        } else if (type.service_id === service.id && (type.name !== s.name || (s.duration_min && s.duration_min !== type.duration_min))) {
            await tx.updateTable('appointment_types').set({ name: s.name.slice(0, 120), ...(s.duration_min ? { duration_min: s.duration_min } : {}) }).where('id', '=', type.id).execute();
        }
    }
    const named = renameVisits(def, renamed);
    return { definition: { ...named, sessions: named.sessions!.map(({ duration_min: _d, ...s }) => s) }, renamed };
}

/**
 * Errors of a list's «درمان همراه» sessions (`sessions.<i>.link.service`, decisions/0312): an active treatment of the
 * clinic other than this one. No side effects.
 */
async function linkedSessionErrors(clinicId: number, serviceId: number, sessions: Session[]): Promise<Record<string, string>> {
    const linked = sessions.map((s, i) => ({ s, i })).filter(({ s }) => s.link);
    if (!linked.length) return {};
    const services = await db().selectFrom('services').select(['id', 'code', 'is_active']).where('clinic_id', '=', clinicId).where('code', 'in', linked.map(({ s }) => s.link!.service)).execute();
    const errors: Record<string, string> = {};
    for (const { s, i } of linked) {
        const t = services.find((x) => x.code === s.link!.service);
        if (!t || !t.is_active) errors[`sessions.${i}.link.service`] = 'این درمان در مطب فعال نیست.';
        else if (t.id === serviceId) errors[`sessions.${i}.link.service`] = 'یک درمان نمی‌تواند همراه خودش باشد.';
    }
    return errors;
}

/**
 * Errors of a session list against the clinic's visits (`sessions.<i>.visit`): a visit the clinic lacks, or one
 * that belongs to another treatment. No side effects.
 */
export async function sessionVisitErrors(clinicId: number, serviceId: number, sessions: Session[]): Promise<Record<string, string>> {
    if (!sessions.length) return {};
    const errors: Record<string, string> = await linkedSessionErrors(clinicId, serviceId, sessions);
    const visits = visitSessions(sessions);
    if (!visits.length) return errors;
    const types = await db().selectFrom('appointment_types').select(['code', 'service_id']).where('clinic_id', '=', clinicId).where('code', 'in', visits.map((s) => s.visit)).execute();
    sessions.forEach((s, i) => {
        if (!isVisit(s)) return;
        const t = types.find((x) => x.code === s.visit);
        if (!t) errors[`sessions.${i}.visit`] = 'ویزیت این جلسه در مطب نیست.';
        else if (t.service_id !== null && t.service_id !== serviceId) errors[`sessions.${i}.visit`] = 'این ویزیت مال درمان دیگری است.';
    });
    return errors;
}

/**
 * Whether a treatment's path follows its sessions: no path yet, or a path that is a plain session list (it equals
 * the path its own reading generates, the prerequisites its conditions made aside, decisions/0297). Anything a list
 * cannot say (a task, a decision, a prerequisite made by hand, an action) makes it «مسیر سفارشی». Decided by the development team under the owner's go 2026-11-09; to review: a builder edit
 * that keeps the path a plain list is taken back by the page's list at the next publish. Pure.
 */
export function pathFollowsSessions(graph: Graph | null): boolean {
    if (!graph) return true;
    const read = sessionsFromGraph(graph);
    return read.length > 0 && isGeneratedPath(graph, read);
}

/**
 * At publish (decisions/0296): when the path follows the sessions (or `rebuild` asks), the new list's path with the
 * treatment's conditions (decisions/0297) becomes the treatment's own path's new published version, unless it is the
 * same. Inputs: the transaction, the person, the treatment, the draft's sessions, its conditions and `rebuild`.
 * Result: the path's code.
 * Throws ValidationError `sessions` when the list cannot make a path the clinic's checks accept. Side effect: a
 * process version, audited `process.published` with `from: 'sessions'`.
 */
export async function publishSessionPath(tx: Tx, userId: number, clinicId: number, serviceId: number, sessions: Session[], conditions: PathCondition[], rebuild: boolean): Promise<string | null> {
    const own = await ownPathOf(tx, clinicId, serviceId);
    if (!own) return null;
    const current = own.current_version_id ? await tx.selectFrom('process_versions').select('graph').where('id', '=', own.current_version_id).executeTakeFirst() : undefined;
    const graph = current ? graphSchema.safeParse(readJson(current.graph, null)) : null;
    const now = graph?.success ? graph.data : null;
    if (!rebuild && !pathFollowsSessions(now)) return own.code;
    if (!sessions.length) throw ValidationError.of('sessions', 'دست‌کم یک جلسه لازم است.');
    const next = generatePath(sessions, conditions);
    if (now && samePath(now, next)) return own.code;
    const errors = checkGraph(next, await pathContext(clinicId, serviceId));
    if (Object.keys(errors).length) throw ValidationError.of('sessions', `مسیر این جلسه‌ها ساخته نشد: ${Object.values(errors)[0]}`);
    await writePublished(tx, clinicId, own.id, next, userId);
    await audit('process.published', { type: 'process', id: own.id }, { from: 'sessions', service: serviceId }, tx);
    return own.code;
}

/**
 * A new published version of a process with this graph; the previous one is retired and its draft dropped. Running
 * instances keep the version they started on. `userId` null: the start-up apply of conditions (decisions/0297).
 */
export async function writePublished(tx: Tx, clinicId: number, processId: number, graph: Graph, userId: number | null): Promise<void> {
    const last = await tx.selectFrom('process_versions').select((eb) => eb.fn.max('version_no').as('n')).where('process_id', '=', processId).executeTakeFirst();
    await tx.deleteFrom('process_versions').where('process_id', '=', processId).where('status', '=', 'draft').execute();
    await tx.updateTable('process_versions').set({ status: 'retired' }).where('process_id', '=', processId).where('status', '=', 'published').execute();
    const v = await tx
        .insertInto('process_versions')
        .values({ clinic_id: clinicId, process_id: processId, version_no: Number(last?.n ?? 0) + 1, status: 'published', graph: toJson(graph), created_by: userId, published_by: userId, published_at: new Date() })
        .executeTakeFirstOrThrow();
    await tx.updateTable('process_definitions').set({ current_version_id: Number(v.insertId), updated_at: new Date() }).where('id', '=', processId).execute();
}

/** A path's map with its visits renamed. Pure. */
export function renamePathVisits(graph: Graph, renamed: Map<string, string>): Graph {
    return { ...graph, stages: graph.stages.map((s) => (s.appointment_type && renamed.has(s.appointment_type) ? { ...s, appointment_type: renamed.get(s.appointment_type)! } : s)) };
}

/**
 * A new treatment's own path (decisions/0296): the given hand-made map (a copied custom path, its visits already
 * the new treatment's) or the one its sessions generate with its conditions (decisions/0297), published at once so
 * the treatment can start. Inputs: the transaction, the clinic, the new treatment, its sessions and conditions, the
 * hand-made map or null, the person. Result: the path's code. No audit (the caller audits the treatment).
 */
export async function makeOwnPath(tx: Tx, clinicId: number, service: { id: number; code: string; name: string }, sessions: Session[], conditions: PathCondition[], custom: Graph | null, userId: number): Promise<string> {
    const used = new Set((await tx.selectFrom('process_definitions').select('code').where('clinic_id', '=', clinicId).execute()).map((p) => p.code));
    let code = service.code.slice(0, 38);
    for (let n = 2; used.has(code); n++) code = `${service.code.slice(0, 34)}_${n}`;
    const r = await tx.insertInto('process_definitions').values({ clinic_id: clinicId, service_id: service.id, code, name: `مسیر ${service.name}`.slice(0, 120), summary: null }).executeTakeFirstOrThrow();
    await writePublished(tx, clinicId, Number(r.insertId), custom ?? generatePath(sessions, conditions), userId);
    return code;
}

/**
 * The sessions and path a new treatment starts from when copied or made from a category's default path
 * (decisions/0296, the critique's copy bug): every visit another treatment owns becomes a `new_…` visit of the
 * new one with that visit's name and duration, and a hand-made path books the new visits. Inputs: the clinic,
 * the sessions (or none: read from the path) and the path. Result: the sessions, and the path to keep when it is
 * hand-made (else null: the sessions generate it). No side effects.
 */
export async function adoptSessions(clinicId: number, sessions: Session[] | undefined, graph: Graph | null): Promise<{ sessions: Session[]; custom: Graph | null }> {
    const list = sessions?.length ? sessions : graph ? sessionsFromGraph(graph) : [];
    const custom = graph && !pathFollowsSessions(graph) ? graph : null;
    if (!list.length) return { sessions: [], custom };
    const visits = visitSessions(list).map((s) => s.visit);
    const types = visits.length ? await db().selectFrom('appointment_types').select(['code', 'service_id', 'duration_min']).where('clinic_id', '=', clinicId).where('code', 'in', visits).execute() : [];
    const renamed = new Map<string, string>();
    const adopted = list.map((s, i) => {
        // A companion, lab or staff row names no visit: it is copied as it is (decisions/0312, 0317).
        if (!isVisit(s)) return s;
        const t = types.find((x) => x.code === s.visit);
        if (t && t.service_id === null) return s;
        const fresh = `${NEW_VISIT_PREFIX}${i + 1}`;
        renamed.set(s.visit, fresh);
        return { ...s, visit: fresh, duration_min: s.duration_min ?? t?.duration_min ?? 30 };
    });
    return { sessions: adopted, custom: custom ? renamePathVisits(custom, renamed) : null };
}

/**
 * Copy a treatment's advice and each session's advice into a new treatment (decisions/0296: copying a treatment
 * copies its advice), the sessions' visits renamed as the copy's. Inputs: the transaction, the clinic, the source
 * and the new treatment, the visit renames (source code → new code). No audit (the caller audits the copy).
 */
export async function copyAdvice(tx: Tx, clinicId: number, fromId: number, toId: number, visits: Map<string, string>): Promise<void> {
    const items = await tx.selectFrom('treatment_advice').select(['id', 'title', 'body', 'in_app', 'sms', 'position']).where('clinic_id', '=', clinicId).where('service_id', '=', fromId).orderBy('position').orderBy('id').execute();
    const ids = new Map<number, number>();
    for (const a of items) {
        const r = await tx.insertInto('treatment_advice').values({ clinic_id: clinicId, service_id: toId, title: a.title, body: a.body, in_app: a.in_app, sms: a.sms, position: a.position }).executeTakeFirstOrThrow();
        ids.set(a.id, Number(r.insertId));
    }
    const links = await tx.selectFrom('visit_advice').select(['visit_code', 'advice_id', 'sort']).where('clinic_id', '=', clinicId).where('service_id', '=', fromId).execute();
    for (const l of links) {
        const advice = ids.get(l.advice_id);
        if (advice) await tx.insertInto('visit_advice').values({ clinic_id: clinicId, service_id: toId, visit_code: visits.get(l.visit_code) ?? l.visit_code, advice_id: advice, sort: l.sort }).execute();
    }
}
