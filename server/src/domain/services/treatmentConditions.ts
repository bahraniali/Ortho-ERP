/**
 * «شرط‌ها و خودکارها» in the database (decisions/0297; the pure rules are in conditions.ts): the clinic's default
 * conditions («شرط‌های پیش‌فرض درمان» in settings), what a treatment's page shows of them, and the path of every
 * treatment whose path follows its sessions, generated again when the defaults change and once at start.
 *
 * Rules it guarantees:
 * - a clinic that never saved its defaults has the starter's; a kind added to the code later joins a saved list
 *   unticked, so the page always offers every kind;
 * - saving the defaults, and the start-up apply, write a new published version of each generated path whose
 *   conditions changed; running treatments keep the version they started on (decisions/0296's rule), so a new
 *   default never blocks a treatment already running;
 * - a hand-made path («مسیر سفارشی») is never rewritten here: its own gates stand, and the page shows them read-only.
 * Never: change a running process instance, a draft's own choices, or another clinic's treatments.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import { graphSchema, type Graph } from '../bpms/graph.js';
import type { AuthUser } from '../identity/users.js';
import { CONDITION_KIND_KEYS, CONDITION_KINDS, conditionKey, conditionLabel, conditionOf, defaultsSchema, effectiveConditions, pathConditions, STARTER_DEFAULTS, type ConditionKind, type DefaultCondition } from './conditions.js';
import type { Definition } from './definition.js';
import { ownPathOf } from './ownPath.js';
import { generatePath, pathSessions, samePath } from './sessionShape.js';
import { pathFollowsSessions, writePublished } from './treatmentSessions.js';

/** The clinic's defaults: its saved list with any kind it lacks unticked, else the starter's. No side effects. */
export async function clinicConditionDefaults(clinicId: number, conn: Conn = db()): Promise<DefaultCondition[]> {
    const row = await conn.selectFrom('treatment_condition_defaults').select('items').where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!row) return STARTER_DEFAULTS.map((d) => ({ ...d }));
    const parsed = defaultsSchema.safeParse(readJson(row.items, []));
    const saved = parsed.success ? parsed.data : [];
    const keys = new Set(saved.map(conditionKey));
    return [...saved, ...STARTER_DEFAULTS.filter((d) => !keys.has(conditionKey(d))).map((d) => ({ ...d, on: false }))];
}

/** The conditions a treatment's path is generated with, for its definition. No side effects. */
export async function conditionsFor(conn: Conn, clinicId: number, d: Pick<Definition, 'sessions' | 'conditions'>) {
    return pathConditions(effectiveConditions(await clinicConditionDefaults(clinicId, conn), d));
}

const saveSchema = z.object({ items: defaultsSchema });

/**
 * Save the clinic's defaults («شرط‌های پیش‌فرض درمان») and generate again every path that follows its sessions.
 * Input: `{ items }`. Throws ValidationError on a wrong item. Side effects: the row, new path versions (only those
 * whose conditions changed), audit `treatment_conditions.updated` with the ticked keys.
 */
export async function saveConditionDefaults(user: AuthUser, input: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const { items } = parse(saveSchema, input);
    return transaction(async (tx) => {
        await tx.insertInto('treatment_condition_defaults').values({ clinic_id: clinicId, items: toJson(items), updated_by: user.id }).onDuplicateKeyUpdate({ items: toJson(items), updated_by: user.id }).execute();
        await audit('treatment_conditions.updated', { type: 'clinic', id: clinicId }, { on: items.filter((i) => i.on).map((i) => `${conditionKey(i)}:${i.scope}`) }, tx);
        return applyConditionsToPaths(tx, clinicId, user.id);
    });
}

/** A treatment's published own path, or null. */
async function publishedPath(conn: Conn, clinicId: number, serviceId: number): Promise<{ id: number; graph: Graph | null } | null> {
    const own = await ownPathOf(conn, clinicId, serviceId);
    if (!own) return null;
    const v = own.current_version_id ? await conn.selectFrom('process_versions').select('graph').where('id', '=', own.current_version_id).executeTakeFirst() : undefined;
    const g = v ? graphSchema.safeParse(readJson(v.graph, null)) : null;
    return { id: own.id, graph: g?.success ? g.data : null };
}

/**
 * Generate again the path of every published treatment of the clinic whose path follows its sessions, with the
 * conditions it has now (see the module's rules). Inputs: the transaction, the clinic, the person (null at start).
 * Result: paths given a new version. Side effect: `process.published` audited with `from: 'conditions'`.
 */
export async function applyConditionsToPaths(tx: Tx, clinicId: number, userId: number | null): Promise<number> {
    const services = await tx
        .selectFrom('services as s')
        .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['s.id', 'v.definition'])
        .where('s.clinic_id', '=', clinicId)
        .execute();
    const defaults = await clinicConditionDefaults(clinicId, tx);
    let changed = 0;
    for (const s of services) {
        const d = readJson<Pick<Definition, 'sessions' | 'conditions'>>(s.definition, {});
        if (!d.sessions?.length) continue;
        const path = await publishedPath(tx, clinicId, s.id);
        if (!path?.graph || !pathFollowsSessions(path.graph)) continue;
        const next = generatePath(pathSessions(d.sessions), pathConditions(effectiveConditions(defaults, d)));
        if (samePath(path.graph, next)) continue;
        await writePublished(tx, clinicId, path.id, next, userId);
        await audit('process.published', { type: 'process', id: path.id }, { from: 'conditions', service: s.id }, tx);
        changed++;
    }
    return changed;
}

/** `applyConditionsToPaths` for every clinic, at start (decisions/0297). Result: paths given a new version. */
export async function applyConditionsEverywhere(): Promise<number> {
    const clinics = await db().selectFrom('clinics').select('id').execute();
    let changed = 0;
    for (const c of clinics) changed += await transaction((tx) => applyConditionsToPaths(tx, c.id, null));
    return changed;
}

/** One gate of a hand-made path, as the treatment page lists it read-only. */
export interface PathGate {
    stage: string;
    label: string;
    /** The kind it stands for, when one does (so the page can say it is the same as a default). */
    key: string | null;
}

/** What the treatment page's «شرط‌ها» shows; the page works out the checklist as the sessions change. */
export interface ConditionsView {
    /** The clinic's ticked defaults, each with the treatments it fits («از تنظیمات مطب»). */
    defaults: Array<{ key: string; kind: ConditionKind; doc?: string; label: string; scope: DefaultCondition['scope'] }>;
    /** Every kind's words, for adding the treatment's own. */
    kinds: Record<ConditionKind, string>;
    /** For a hand-made path: its own gates, shown read-only. */
    gates: PathGate[];
}

/**
 * The treatment page's «شرط‌ها»: the clinic's ticked defaults, the kinds, and for a hand-made path the gates its
 * path really has, read-only. No side effects.
 */
export async function conditionsView(clinicId: number, serviceId: number, mode: 'generated' | 'custom'): Promise<ConditionsView> {
    const defaults = (await clinicConditionDefaults(clinicId)).filter((d) => d.on).map((d) => ({ key: conditionKey(d), kind: d.kind, ...(d.doc ? { doc: d.doc } : {}), label: conditionLabel(d), scope: d.scope }));
    const kinds = Object.fromEntries(CONDITION_KIND_KEYS.map((k) => [k, CONDITION_KINDS[k].label])) as Record<ConditionKind, string>;
    if (mode === 'generated') return { defaults, kinds, gates: [] };
    const path = await publishedPath(db(), clinicId, serviceId);
    const gates = (path?.graph?.stages ?? []).flatMap((s) =>
        s.prerequisites
            .filter((p) => p.mode === 'block')
            .map((p) => {
                const c = conditionOf(p);
                return { stage: s.label, label: c ? conditionLabel(c) : p.label, key: c ? conditionKey(c) : null };
            }),
    );
    return { defaults, kinds, gates };
}
