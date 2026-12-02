/**
 * Each treatment owns its «مسیر درمان» (decisions/0287, owner's ask 2026-11-09: the implant's path must not
 * offer orthodontic visits, or any other treatment's). A path used to be a library item that several
 * treatments named by code, so its editor could not know whose visits to offer; a treatment made by hand
 * even ran the consultation's path. Now a process carries its owner (`process_definitions.service_id`).
 *
 * Rules it guarantees:
 * - every treatment's working definition (its draft, else its published version) names a path it owns:
 *   an unowned path goes to its first user (a treatment whose code is the path's code first, then by
 *   sort), every other user gets its own copy of the path's published map, and the treatment's published
 *   version and draft are pointed at the copy in place (before launch, owner 2026-11-09: a version's
 *   path is only read when a treatment starts; running treatments keep their process version);
 * - a path's stages may book only the visits of its treatment's branch: the treatment's own visits, the
 *   general ones and those of other treatments in the same branch (`pathTypes`); a path no treatment owns
 *   may book any visit;
 * - copying another treatment's path into this one replaces this path's draft and never touches a
 *   published version or a visit type.
 * Never: delete a process or a version, change a visit type, or read another clinic's records.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { GraphContext } from '../bpms/graph.js';
import type { AuthUser } from '../identity/users.js';
import { GENERAL, typeBranches } from '../scheduling/visitBranches.js';
import { BRANCHES, type Branch } from './branches.js';

interface ServiceRow { id: number; code: string; name: string; sort: number; current_version_id: number | null }
interface VersionRow { id: number; service_id: number; status: string; definition: unknown }
interface ProcessRow { id: number; code: string; service_id: number | null; current_version_id: number | null }

const processOf = (v: VersionRow) => readJson<{ process?: string }>(v.definition, {}).process ?? null;

/**
 * Give every treatment of the clinic a path of its own (see the module's rules). Idempotent: a clinic
 * whose treatments already own their paths is left as it is. Inputs: a connection (a transaction when the
 * caller just added treatments) and the clinic. Result: the number of paths copied. No audit: it only
 * files what existed (the caller audits what made the treatments).
 */
export async function giveTreatmentsTheirPaths(conn: Conn, clinicId: number): Promise<number> {
    const [services, versions, processes] = await Promise.all([
        conn.selectFrom('services').select(['id', 'code', 'name', 'sort', 'current_version_id']).where('clinic_id', '=', clinicId).orderBy('sort').orderBy('id').execute(),
        conn.selectFrom('service_versions').select(['id', 'service_id', 'status', 'definition']).where('clinic_id', '=', clinicId).where('status', 'in', ['draft', 'published']).execute(),
        conn.selectFrom('process_definitions').select(['id', 'code', 'service_id', 'current_version_id']).where('clinic_id', '=', clinicId).execute(),
    ]);
    const byCode = new Map(processes.map((p) => [p.code, p]));
    const usedCodes = new Set(processes.map((p) => p.code));
    const working = new Map<number, string>();
    for (const s of services) {
        const own = versions.filter((v) => v.service_id === s.id);
        const v = own.find((x) => x.status === 'draft') ?? own.find((x) => x.id === s.current_version_id);
        const code = v ? processOf(v) : null;
        if (code && byCode.has(code)) working.set(s.id, code);
    }
    // The treatment named after a path keeps it (the starter's consultation, fixed and aligner); the rest by sort.
    const ordered = [...services].sort((a, b) => Number(working.get(b.id) === b.code) - Number(working.get(a.id) === a.code));
    let copied = 0;
    for (const s of ordered) {
        const code = working.get(s.id);
        if (!code) continue;
        const p = byCode.get(code)!;
        if (p.service_id === s.id) continue;
        if (p.service_id === null) {
            await conn.updateTable('process_definitions').set({ service_id: s.id }).where('id', '=', p.id).execute();
            p.service_id = s.id;
            continue;
        }
        const copy = await copyProcess(conn, clinicId, p, s, usedCodes);
        byCode.set(copy.code, copy);
        for (const v of versions.filter((x) => x.service_id === s.id && processOf(x) === code)) {
            await conn.updateTable('service_versions').set({ definition: toJson({ ...readJson<Record<string, unknown>>(v.definition, {}), process: copy.code }) }).where('id', '=', v.id).execute();
        }
        copied++;
    }
    return copied;
}

/** Run `giveTreatmentsTheirPaths` for every clinic, at start (decisions/0287). Result: paths copied. */
export async function giveEveryTreatmentItsPath(): Promise<number> {
    const clinics = await db().selectFrom('clinics').select('id').execute();
    let copied = 0;
    for (const c of clinics) copied += await transaction((tx) => giveTreatmentsTheirPaths(tx, c.id));
    return copied;
}

/** A free process code made from the treatment's code. */
function freeCode(base: string, used: Set<string>): string {
    const stem = base.slice(0, 34);
    let code = stem.length >= 2 ? stem : `path_${stem}`;
    for (let n = 2; used.has(code); n++) code = `${stem}_${n}`;
    used.add(code);
    return code;
}

/** A copy of a path's published map (else its draft) owned by the treatment and named after it, published when the source was. */
async function copyProcess(conn: Conn, clinicId: number, source: ProcessRow, owner: ServiceRow, used: Set<string>): Promise<ProcessRow> {
    const versions = await conn.selectFrom('process_versions').select(['id', 'status', 'graph', 'created_by']).where('process_id', '=', source.id).orderBy('version_no', 'desc').execute();
    const from = versions.find((v) => v.id === source.current_version_id) ?? versions.find((v) => v.status === 'draft');
    const code = freeCode(owner.code, used);
    const r = await conn.insertInto('process_definitions').values({ clinic_id: clinicId, service_id: owner.id, code, name: `مسیر ${owner.name}`.slice(0, 120), summary: null }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    const published = from?.id === source.current_version_id;
    const graph = from ? readJson(from.graph, null) : { start: 'start', stages: [] };
    const v = await conn
        .insertInto('process_versions')
        .values({ clinic_id: clinicId, process_id: id, version_no: 1, status: published ? 'published' : 'draft', graph: toJson(graph), created_by: from?.created_by ?? null, ...(published ? { published_by: from?.created_by ?? null, published_at: new Date() } : {}) })
        .executeTakeFirstOrThrow();
    const current = published ? Number(v.insertId) : null;
    if (current) await conn.updateTable('process_definitions').set({ current_version_id: current }).where('id', '=', id).execute();
    return { id, code, service_id: owner.id, current_version_id: current };
}

/** Which visits a path offers: «این درمان», «عمومی», or another treatment of the same branch. */
export type PathTypeGroup = 'own' | 'general' | 'branch';

/** A visit a path's stage may book, with its group for the picker. */
export interface PathType { code: string; name: string; group: PathTypeGroup }

/**
 * The visits a path may book and those it may not (see the module's rules). Inputs: the clinic and the
 * path's owner (null: any visit). Result: `allowed` in the clinic's order, `foreign` the codes of the rest.
 * No side effects.
 */
export async function pathTypes(clinicId: number, ownerId: number | null): Promise<{ allowed: PathType[]; foreign: Set<string> }> {
    const [types, owner, branches] = await Promise.all([
        db().selectFrom('appointment_types').select(['id', 'code', 'name', 'service_id']).where('clinic_id', '=', clinicId).orderBy('sort').orderBy('name').execute(),
        ownerId ? db().selectFrom('services').select(['id', 'category']).where('id', '=', ownerId).where('clinic_id', '=', clinicId).executeTakeFirst() : Promise.resolve(undefined),
        typeBranches(clinicId),
    ]);
    if (!owner) return { allowed: types.map((t) => ({ code: t.code, name: t.name, group: t.service_id ? 'branch' : 'general' })), foreign: new Set() };
    const branch = (owner.category in BRANCHES ? owner.category : GENERAL) as Branch;
    const allowed: PathType[] = [];
    const foreign = new Set<string>();
    for (const t of types) {
        const b = branches.get(t.id) ?? GENERAL;
        if (t.service_id === owner.id) allowed.push({ code: t.code, name: t.name, group: 'own' });
        else if (b === GENERAL) allowed.push({ code: t.code, name: t.name, group: 'general' });
        else if (b === branch) allowed.push({ code: t.code, name: t.name, group: 'branch' });
        else foreign.add(t.code);
    }
    return { allowed, foreign };
}

/**
 * What a path's map is checked against (graph.ts `checkGraph`): the visits it may book, the clinic's paths, and the
 * active treatments a «درمان همراه» stage may start, never its own (decisions/0312). No side effects.
 */
export async function pathContext(clinicId: number, ownerId: number | null): Promise<GraphContext> {
    const [types, procs, services] = await Promise.all([
        pathTypes(clinicId, ownerId),
        db().selectFrom('process_definitions').select('code').where('clinic_id', '=', clinicId).execute(),
        db().selectFrom('services').select(['id', 'code']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).execute(),
    ]);
    const self = ownerId ? (await db().selectFrom('services').select('code').where('id', '=', ownerId).executeTakeFirst())?.code : undefined;
    return { appointmentTypes: new Set(types.allowed.map((t) => t.code)), foreignTypes: types.foreign, processes: new Set(procs.map((p) => p.code)), services: new Set(services.map((x) => x.code)), ...(self ? { self } : {}) };
}

/**
 * The treatments a path may start as «درمان همراه» (decisions/0312): the clinic's active treatments but the owner
 * itself, by sort. Input: the clinic and the path's owner (null: none left out). No side effects.
 */
export async function companionChoices(conn: Conn, clinicId: number, ownerId: number | null): Promise<Array<{ code: string; name: string }>> {
    let q = conn.selectFrom('services').select(['code', 'name']).where('clinic_id', '=', clinicId).where('is_active', '=', 1);
    if (ownerId) q = q.where('id', '!=', ownerId);
    return q.orderBy('sort').orderBy('name').execute();
}

/** The treatment's own path, or null while it has none (a treatment made before its first save). No side effects. */
export async function ownPathOf(conn: Conn, clinicId: number, serviceId: number): Promise<{ id: number; code: string; name: string; current_version_id: number | null } | null> {
    return (await conn.selectFrom('process_definitions').select(['id', 'code', 'name', 'current_version_id']).where('clinic_id', '=', clinicId).where('service_id', '=', serviceId).orderBy('id').executeTakeFirst()) ?? null;
}

const copySchema = z.object({ from: z.coerce.number().int().positive() });

/**
 * «کپی از مسیر درمان دیگر» (decisions/0287): put another treatment's path (its published map) into this
 * treatment's path as a draft, to edit and publish in the path's editor. Stages that book visits of
 * another branch keep them and are flagged there until replaced. Inputs: the treatment and `{from}`, the
 * other treatment's id. Result: this treatment's process id. Throws HttpError 404 (another clinic's
 * treatment), ValidationError 'from' (the same treatment, or one without a published path). Side effects:
 * the path's draft is replaced; audit `process.copied`.
 */
export async function copyPathFrom(user: AuthUser, serviceId: number, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    // Another clinic's treatment is 404 before anything about the input is said.
    const service = await db().selectFrom('services').select('id').where('id', '=', serviceId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!service) throw new HttpError(404);
    const { from } = parse(copySchema, input);
    if (from === serviceId) throw ValidationError.of('from', 'درمان دیگری را انتخاب کنید.');
    return transaction(async (tx) => {
        await giveTreatmentsTheirPaths(tx, clinicId);
        const [mine, theirs] = await Promise.all([ownPathOf(tx, clinicId, serviceId), ownPathOf(tx, clinicId, from)]);
        if (!mine) throw ValidationError.of('from', 'این درمان هنوز مسیر درمان ندارد؛ اول پیش‌نویس را ذخیره کنید.');
        const source = theirs?.current_version_id ? await tx.selectFrom('process_versions').select('graph').where('id', '=', theirs.current_version_id).executeTakeFirst() : undefined;
        if (!theirs || !source) throw ValidationError.of('from', 'مسیر درمان آن درمان هنوز فعال نشده است.');
        const draft = await tx.selectFrom('process_versions').select('id').where('process_id', '=', mine.id).where('status', '=', 'draft').forUpdate().executeTakeFirst();
        if (draft) await tx.updateTable('process_versions').set({ graph: toJson(readJson(source.graph, null)) }).where('id', '=', draft.id).execute();
        else {
            const last = await tx.selectFrom('process_versions').select((eb) => eb.fn.max('version_no').as('n')).where('process_id', '=', mine.id).executeTakeFirst();
            await tx.insertInto('process_versions').values({ clinic_id: clinicId, process_id: mine.id, version_no: Number(last?.n ?? 0) + 1, status: 'draft', graph: toJson(readJson(source.graph, null)), created_by: user.id }).execute();
        }
        await audit('process.copied', { type: 'process', id: mine.id }, { from_service: from, from_process: theirs.id }, tx);
        return mine.id;
    });
}
