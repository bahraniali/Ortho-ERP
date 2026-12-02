/**
 * Each treatment owns its session actions («کارهای درمانی این درمان», decisions/0288). Owner's decision
 * 2026-11-09: the clinic-wide catalogue page and the treatment's list of catalogue codes were the same thing
 * twice and confused him, so a treatment now holds its actions with their fields (`own_actions` in its
 * versioned definition) and, per visit, which of them are open (`visit_actions`). Two treatments with the same
 * action each hold their own copy, like their paths (decisions/0287).
 *
 * Rules it guarantees:
 * - a session of a treatment offers its treatment's current published `own_actions` (plus its forms), the
 *   visit's open ones first and the rest under «کارهای دیگر», so a doctor is never blocked; «یادداشت» is
 *   always offered and open;
 * - a version made before 0288 (no `own_actions`) and a session without a treatment are offered from the
 *   clinic's catalogue, as before, so nothing running breaks before the start-up copy;
 * - the start-up copy (`giveTreatmentsTheirActions`) fills `own_actions` once per published version and draft
 *   from the clinic's catalogue, and adds an action a form uses but the treatment lacks; it never changes an
 *   action a treatment already owns;
 * - an action keeps its code wherever it is copied, so clinic-wide rules keyed by code (stock, earnings,
 *   defaults, reports) keep meaning; a new action gets a free `a_<n>` code from the server, never typed;
 * - clinic-wide pages read `clinicActions`: each code once, the treatments' own first, then the catalogue's.
 * Never: change a recorded action, a retired version or another clinic's treatments.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { ACTION_BRANCHES, GENERAL_DENTISTRY_ACTIONS, NOTE, STARTING_CATALOGUE, readyActionsOf, type ActionDef } from '../clinical/catalogue.js';
import { currentCatalogue } from '../clinical/catalogueStore.js';
import { sessionTemplatesSchema, type SessionTemplate } from '../clinical/templateShape.js';
import { BRANCHES, type Branch } from './branches.js';
import { definitionSchema } from './definition.js';
import { offerActions } from './treatmentActions.js';
import { openByVisit, sessionsSchema } from './sessionShape.js';

/** What a treatment version says about its actions. */
export interface TreatmentActions {
    /** Its own actions; null for a version made before decisions/0288 (offered from the catalogue). */
    own: ActionDef[] | null;
    /** The open action codes per visit code; a visit with no entry has all open. */
    visits: Record<string, string[]>;
    /** The retired list of catalogue codes (decisions/0241), read only while `own` is null. */
    listed: string[];
    /** Its sessions' visits (decisions/0296); null for a version made before them. A visit outside them is a general one. */
    sessionVisits: string[] | null;
    /** The starting values each session gives its actions, by visit then action code (decisions/0296). */
    presets: Record<string, Record<string, Record<string, unknown>>>;
}

/** The actions a session offers: the visit's open ones and the rest («کارهای دیگر»). */
export interface ActionOffer {
    /** The catalogue version actions are also recorded with, the fallback for reading them. */
    catalogueId: number;
    /** Whether they are the treatment's own; then actions are recorded with the treatment's version. */
    fromTreatment: boolean;
    open: ActionDef[];
    closed: ActionDef[];
}

/** The actions a stored treatment definition holds; nothing when it no longer parses. Pure. */
export function treatmentActionsOf(definition: unknown): TreatmentActions {
    const raw = readJson<{ own_actions?: unknown; visit_actions?: unknown; actions?: unknown; sessions?: unknown }>(definition, {});
    const own = raw.own_actions === undefined ? null : definitionSchema.shape.own_actions.safeParse(raw.own_actions);
    const listed = definitionSchema.shape.actions.safeParse(raw.actions ?? []);
    const base = { own: own?.success ? (own.data ?? null) : null, listed: listed.success ? listed.data : [] };
    // Since decisions/0296 each session holds its open actions and starting values; older versions, their visits.
    const sessions = raw.sessions === undefined ? null : sessionsSchema.safeParse(raw.sessions);
    if (sessions?.success) return { ...base, visits: openByVisit(sessions.data), sessionVisits: sessions.data.map((x) => x.visit), presets: Object.fromEntries(sessions.data.map((x) => [x.visit, x.defaults])) };
    const visits = definitionSchema.shape.visit_actions.safeParse(raw.visit_actions ?? {});
    return { ...base, visits: visits.success ? visits.data : {}, sessionVisits: null, presets: {} };
}

/**
 * Split a treatment's own actions for one visit: the visit's open ones (and «یادداشت») first, in the
 * treatment's order, then the rest. No entry for the visit, or no visit, opens all. Pure.
 */
export function splitForVisit(own: ActionDef[], visits: Record<string, string[]>, visit: string | null): { open: ActionDef[]; closed: ActionDef[] } {
    const offered = own.filter((a) => a.enabled);
    const listed = visit ? visits[visit] : undefined;
    if (!listed) return { open: offered, closed: [] };
    const open = new Set([...listed, NOTE]);
    return { open: offered.filter((a) => open.has(a.code)), closed: offered.filter((a) => !open.has(a.code)) };
}

/**
 * What a session offers (see the module's rules). Inputs: the treatment's actions (null without a treatment)
 * and the session's visit type. Side effects: only `currentCatalogue`'s first-read insert.
 */
export async function actionOffer(conn: Conn, clinicId: number, actions: TreatmentActions | null, visit: string | null): Promise<ActionOffer> {
    const catalogue = await currentCatalogue(conn, clinicId);
    if (actions?.own) return { catalogueId: catalogue.id, fromTreatment: true, ...splitForVisit(withNote(actions.own, catalogue.definition.actions), actions.visits, visit) };
    const legacy = offerActions(catalogue.definition.actions, actions?.listed ?? []);
    return { catalogueId: catalogue.id, fromTreatment: false, open: legacy.own, closed: legacy.other };
}

/** Actions of one more source offered at a general visit's session (decisions/0296): another treatment, or the clinic's own. */
export interface ActionGroup {
    /** The patient's other active treatment the actions come from; null for the clinic's general actions. */
    treatment_id: number | null;
    name: string;
    actions: ActionDef[];
}

/**
 * Whether a session's visit is a general one (decisions/0296: «ویزیت عمومی» like an emergency): its treatment has
 * sessions and none of them books this visit, and the visit belongs to no treatment. Pure.
 */
export function isGeneralVisit(actions: TreatmentActions | null, visit: string | null, visitOwner: number | null | undefined): boolean {
    return !!visit && visitOwner === null && !!actions?.sessionVisits && !actions.sessionVisits.includes(visit);
}

/**
 * The patient's other active treatments' actions, each its current published own actions, and the clinic's
 * catalogue actions of no branch, for a general visit's session (decisions/0296, owner 2026-11-09: «یک جلسهٔ ویزیت
 * عمومی کارهای درمان‌های فعال بیمار را پیشنهاد می‌کند»). «یادداشت» is the session's own. No side effects beyond
 * `currentCatalogue`'s.
 */
export async function generalVisitGroups(conn: Conn, clinicId: number, patientId: number, treatmentId: number | null, mine: ActionDef[]): Promise<ActionGroup[]> {
    const [catalogue, rows] = await Promise.all([
        currentCatalogue(conn, clinicId),
        conn
            .selectFrom('patient_treatments as t')
            .innerJoin('services as s', 's.id', 't.service_id')
            .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
            .select(['t.id', 's.name', 'v.definition'])
            .where('t.clinic_id', '=', clinicId)
            .where('t.patient_id', '=', patientId)
            .where('t.status', '=', 'active')
            .orderBy('t.id')
            .execute(),
    ]);
    const groups: ActionGroup[] = rows
        .filter((r) => r.id !== treatmentId)
        .map((r) => ({ treatment_id: r.id, name: r.name, actions: (treatmentActionsOf(r.definition).own ?? []).filter((a) => a.enabled && a.code !== NOTE) }))
        .filter((g) => g.actions.length > 0);
    const have = new Set([...mine, ...groups.flatMap((g) => g.actions)].map((a) => a.code));
    const general = catalogue.definition.actions.filter((a) => a.enabled && a.code !== NOTE && !ACTION_BRANCHES[a.code] && !have.has(a.code));
    return general.length ? [...groups, { treatment_id: null, name: 'کارهای عمومی', actions: general }] : groups;
}

/**
 * The current published actions of one of the patient's active treatments, for an action taken from it at a
 * general visit's session: its version (actions are recorded with it) and its own actions; null when it is not
 * the patient's active treatment or has none. No side effects.
 */
export async function activeTreatmentActions(conn: Conn, clinicId: number, patientId: number, treatmentId: number): Promise<{ versionId: number; actions: ActionDef[] } | null> {
    const r = await conn
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['v.id', 'v.definition'])
        .where('t.id', '=', treatmentId)
        .where('t.clinic_id', '=', clinicId)
        .where('t.patient_id', '=', patientId)
        .where('t.status', '=', 'active')
        .executeTakeFirst();
    const own = r ? treatmentActionsOf(r.definition).own : null;
    return r && own ? { versionId: r.id, actions: own.filter((a) => a.enabled) } : null;
}

/** Every action an offer holds, open first. Pure. */
export const offeredActions = (offer: ActionOffer): ActionDef[] => [...offer.open, ...offer.closed];

/**
 * The clinic's actions for pages keyed by action code (defaults, stock rules, earnings, the chart, price
 * items): each code once, the treatments' own actions first (current published versions, by the treatments'
 * order), then the catalogue's actions no treatment has. No side effects beyond `currentCatalogue`'s.
 */
export async function clinicActions(conn: Conn, clinicId: number): Promise<ActionDef[]> {
    const [catalogue, rows] = await Promise.all([
        currentCatalogue(conn, clinicId),
        conn.selectFrom('services as s').innerJoin('service_versions as v', 'v.id', 's.current_version_id').select('v.definition').where('s.clinic_id', '=', clinicId).orderBy('s.sort').orderBy('s.id').execute(),
    ]);
    const out = new Map<string, ActionDef>();
    for (const r of rows) for (const a of treatmentActionsOf(r.definition).own ?? []) if (!out.has(a.code)) out.set(a.code, a);
    for (const a of catalogue.definition.actions) if (!out.has(a.code)) out.set(a.code, a);
    return [...out.values()];
}

/**
 * Where «افزودن از کارهای آماده» and «از درمان دیگر» take an action from: the clinic's catalogue and every
 * ready action (each code once, without «یادداشت»), and each other treatment's own actions. No side effects
 * beyond `currentCatalogue`'s.
 */
export async function actionSources(clinicId: number, serviceId: number): Promise<{ ready: ActionDef[]; treatments: Array<{ id: number; name: string; actions: ActionDef[] }> }> {
    const [catalogue, rows] = await Promise.all([
        currentCatalogue(db(), clinicId),
        db().selectFrom('services as s').innerJoin('service_versions as v', 'v.id', 's.current_version_id').select(['s.id', 's.name', 'v.definition']).where('s.clinic_id', '=', clinicId).where('s.id', '!=', serviceId).orderBy('s.sort').orderBy('s.name').execute(),
    ]);
    return {
        ready: actionPool(catalogue.definition.actions.filter((a) => a.enabled)).filter((a) => a.code !== NOTE),
        treatments: rows.map((r) => ({ id: r.id, name: r.name, actions: (treatmentActionsOf(r.definition).own ?? []).filter((a) => a.code !== NOTE) })).filter((t) => t.actions.length > 0),
    };
}

/** The given actions, then every ready action whose code they lack. Pure. */
function actionPool(first: ActionDef[]): ActionDef[] {
    const out = new Map<string, ActionDef>();
    for (const a of [...first, ...STARTING_CATALOGUE.actions, ...GENERAL_DENTISTRY_ACTIONS]) if (!out.has(a.code)) out.set(a.code, a);
    return [...out.values()];
}

/** The list with «یادداشت» first when it lacks one (a hand-made version), so a session can always write a note. Pure. */
function withNote(own: ActionDef[], catalogue: ActionDef[]): ActionDef[] {
    if (own.some((a) => a.code === NOTE)) return own;
    return [catalogue.find((a) => a.code === NOTE) ?? STARTING_CATALOGUE.actions.find((a) => a.code === NOTE)!, ...own];
}

/**
 * The visits of the ready treatments and the actions each opens (owner's example 2026-11-09: «ویزیت نصب براکت:
 * باند؛ ویزیت ماهانه: وایر، الاستیک، پاور چین»). A visit not named here starts with all its actions open.
 */
export const READY_OPEN_ACTIONS: Readonly<Record<string, Record<string, string[]>>> = {
    consultation: { consult: ['exam'], records: ['exam'] },
    ortho_fixed: {
        bonding: ['bond', 'band', 'wire', 'exam'],
        adjustment: ['wire', 'elastic', 'chain', 'rebond', 'exam'],
        debond: ['debond', 'exam'],
        emergency: ['rebond', 'wire', 'chain'],
        retainer: ['debond'],
        retention_check: ['exam'],
    },
    ortho_aligner: {
        aligner_delivery: ['aligner', 'ipr', 'exam'],
        aligner_checkup: ['aligner', 'ipr', 'elastic', 'exam'],
        emergency: ['aligner'],
        retainer: ['debond'],
        retention_check: ['exam'],
    },
};

/** The codes a treatment's forms add (decisions/0227). Pure. */
function formCodes(templates: SessionTemplate[]): string[] {
    return [...new Set(templates.flatMap((t) => t.actions.map((a) => a.code)))];
}

/**
 * A pre-0288 version's first own actions: «یادداشت», then the catalogue actions its old list named, or, with
 * no list, the enabled catalogue actions of its branch and the clinic's own actions (the ready actions of its
 * branch when the catalogue has none, every enabled action when the branch has no ready ones), then what its
 * forms add. Catalogue order. Pure.
 */
export function startingOwnActions(listed: string[], forms: SessionTemplate[], catalogue: ActionDef[], branch: Branch): ActionDef[] {
    const enabled = catalogue.filter((a) => a.enabled && a.code !== NOTE);
    let base: ActionDef[];
    if (listed.length) base = enabled.filter((a) => listed.includes(a.code));
    else {
        const ofBranch = enabled.filter((a) => ACTION_BRANCHES[a.code] === branch);
        const clinicsOwn = enabled.filter((a) => !ACTION_BRANCHES[a.code]);
        base = ofBranch.length ? [...ofBranch, ...clinicsOwn] : readyActionsOf([branch]).length ? [...readyActionsOf([branch]), ...clinicsOwn] : enabled;
    }
    const pool = actionPool(catalogue);
    const note = pool.find((a) => a.code === NOTE)!;
    const have = new Set(base.map((a) => a.code));
    const added = formCodes(forms).flatMap((c) => (c === NOTE || have.has(c) ? [] : pool.filter((a) => a.code === c)));
    return [{ ...note, enabled: true }, ...base, ...added.map((a) => ({ ...a, enabled: true }))].slice(0, 80);
}

/** The ready open sets of a treatment for the visits it has, each kept to codes it owns plus its forms' actions on that visit. Pure. */
export function readyVisitActions(serviceCode: string, visits: ReadonlySet<string>, own: ActionDef[], forms: SessionTemplate[]): Record<string, string[]> {
    const codes = new Set(own.map((a) => a.code));
    const out: Record<string, string[]> = {};
    for (const [visit, open] of Object.entries(READY_OPEN_ACTIONS[serviceCode] ?? {})) {
        if (!visits.has(visit)) continue;
        const list = [...new Set([...open, ...formCodes(forms.filter((f) => f.visit === visit))])].filter((c) => codes.has(c) && c !== NOTE);
        if (list.length) out[visit] = list;
    }
    return out;
}

/**
 * Give every treatment of the clinic its own actions (see the module's rules): a published version or draft
 * without `own_actions` gets its first ones and the ready open sets of its visits; one with them gets any
 * action its forms use but it lacks. Idempotent. Inputs: a connection (a transaction when the caller just
 * added treatments or forms) and the clinic. Result: versions changed. No audit: it only files what the
 * clinic already had.
 */
export async function giveTreatmentsTheirActions(conn: Conn, clinicId: number): Promise<number> {
    const [catalogue, services, versions, types] = await Promise.all([
        currentCatalogue(conn, clinicId),
        conn.selectFrom('services').select(['id', 'code', 'category', 'current_version_id']).where('clinic_id', '=', clinicId).execute(),
        conn.selectFrom('service_versions').select(['id', 'service_id', 'status', 'definition']).where('clinic_id', '=', clinicId).where('status', 'in', ['draft', 'published']).execute(),
        conn.selectFrom('appointment_types').select(['code', 'service_id']).where('clinic_id', '=', clinicId).execute(),
    ]);
    const pool = actionPool(catalogue.definition.actions);
    let changed = 0;
    for (const v of versions) {
        const s = services.find((x) => x.id === v.service_id);
        if (!s || (v.status === 'published' && v.id !== s.current_version_id)) continue;
        const def = readJson<Record<string, unknown>>(v.definition, {});
        const forms = sessionTemplatesSchema.safeParse(def.session_templates ?? []);
        const templates = forms.success ? forms.data : [];
        const mine = treatmentActionsOf(def);
        let next: Record<string, unknown>;
        if (def.own_actions === undefined) {
            const branch = (s.category in BRANCHES ? s.category : 'general') as Branch;
            const own = startingOwnActions(mine.listed, templates, catalogue.definition.actions, branch);
            const listedTypes = new Set(Array.isArray(def.appointment_types) ? (def.appointment_types as string[]) : []);
            const visits = new Set(types.filter((t) => t.service_id === s.id || (t.service_id === null && listedTypes.has(t.code))).map((t) => t.code));
            // A version with sessions (decisions/0296) keeps its open actions there; «all open» until set.
            next = def.shape || Array.isArray(def.sessions) ? { ...def, own_actions: own } : { ...def, own_actions: own, visit_actions: readyVisitActions(s.code, visits, own, templates) };
        } else {
            if (!mine.own) continue;
            const have = new Set(mine.own.map((a) => a.code));
            const missing = formCodes(templates).flatMap((c) => (have.has(c) ? [] : pool.filter((a) => a.code === c).map((a) => ({ ...a, enabled: true }))));
            if (!missing.length) continue;
            next = { ...def, own_actions: [...mine.own, ...missing].slice(0, 80) };
        }
        await conn.updateTable('service_versions').set({ definition: toJson(next) }).where('id', '=', v.id).execute();
        changed++;
    }
    return changed;
}

/** Run `giveTreatmentsTheirActions` for every clinic, at start (decisions/0288). Result: versions changed. */
export async function giveEveryTreatmentItsActions(): Promise<number> {
    const clinics = await db().selectFrom('clinics').select('id').execute();
    let changed = 0;
    for (const c of clinics) changed += await transaction((tx) => giveTreatmentsTheirActions(tx, c.id));
    return changed;
}

/** Codes the treatment page hands for actions added on the page; the server swaps them for free `a_<n>` codes. */
export const NEW_ACTION_PREFIX = 'new_';

/**
 * Give the actions a treatment page added their codes (owner's decision 2026-11-09: nobody types English
 * codes): each `new_…` code the clinic does not already use becomes the first free `a_<n>`, unique across
 * the clinic's catalogue, its treatments' versions and its recorded actions, and the visits' open lists and
 * the forms' actions follow the new code. Inputs: the draft definition as sent. Result: the definition with
 * codes, and the visits' open lists kept to its own codes. No side effects.
 */
export async function nameNewActions(conn: Conn, clinicId: number, input: unknown): Promise<unknown> {
    if (!input || typeof input !== 'object' || !Array.isArray((input as { own_actions?: unknown }).own_actions)) return input;
    const d = input as { own_actions: Array<{ code?: unknown }>; visit_actions?: Record<string, unknown>; session_templates?: unknown; sessions?: unknown };
    const used = await usedCodes(conn, clinicId);
    const renamed = new Map<string, string>();
    let n = 1;
    const own = d.own_actions.map((a) => {
        const code = typeof a?.code === 'string' ? a.code : '';
        if (code && !(code.startsWith(NEW_ACTION_PREFIX) && !used.has(code))) return a;
        while (used.has(`a_${n}`)) n++;
        const fresh = `a_${n}`;
        used.add(fresh);
        if (code) renamed.set(code, fresh);
        return { ...a, code: fresh };
    });
    const rename = (c: unknown) => (typeof c === 'string' ? (renamed.get(c) ?? c) : c);
    const codes = new Set(own.map((a) => (a as { code: string }).code));
    const visits = Object.fromEntries(Object.entries(d.visit_actions ?? {}).map(([visit, list]) => [visit, Array.isArray(list) ? [...new Set(list.map(rename))].filter((c) => codes.has(c as string)) : list]));
    const templates = Array.isArray(d.session_templates)
        ? (d.session_templates as Array<Record<string, unknown>>).map((t) => (Array.isArray(t?.actions) ? { ...t, actions: (t.actions as Array<Record<string, unknown>>).map((a) => ({ ...a, code: rename(a?.code) })) } : t))
        : d.session_templates;
    // Each session's open list and starting values follow too, kept to the treatment's codes (decisions/0296).
    const sessions = Array.isArray(d.sessions)
        ? (d.sessions as Array<Record<string, unknown>>).map((x) => ({
              ...x,
              open: Array.isArray(x?.open) ? [...new Set((x.open as unknown[]).map(rename))].filter((c) => codes.has(c as string)) : (x?.open ?? null),
              defaults: Object.fromEntries(Object.entries((x?.defaults as Record<string, unknown>) ?? {}).map(([c, v]) => [rename(c) as string, v]).filter(([c]) => codes.has(c as string))),
          }))
        : d.sessions;
    return { ...d, own_actions: own, visit_actions: visits, ...(d.session_templates === undefined ? {} : { session_templates: templates }), ...(d.sessions === undefined ? {} : { sessions }) };
}

/** Every action code the clinic uses anywhere: its catalogue versions, its treatments' versions, its records and the ready lists. */
async function usedCodes(conn: Conn, clinicId: number): Promise<Set<string>> {
    const [catalogues, versions, recorded] = await Promise.all([
        conn.selectFrom('action_catalogues').select('definition').where('clinic_id', '=', clinicId).execute(),
        conn.selectFrom('service_versions').select('definition').where('clinic_id', '=', clinicId).execute(),
        conn.selectFrom('clinical_actions').select('code').distinct().where('clinic_id', '=', clinicId).execute(),
    ]);
    const used = new Set<string>([...STARTING_CATALOGUE.actions, ...GENERAL_DENTISTRY_ACTIONS].map((a) => a.code));
    for (const c of catalogues) for (const a of readJson<{ actions?: Array<{ code?: string }> }>(c.definition, {}).actions ?? []) if (a?.code) used.add(a.code);
    for (const v of versions) for (const a of readJson<{ own_actions?: Array<{ code?: string }> }>(v.definition, {}).own_actions ?? []) if (a?.code) used.add(a.code);
    for (const r of recorded) used.add(r.code);
    return used;
}
