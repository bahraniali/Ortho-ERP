/**
 * The usage rules seen from a treatment («کم شدن خودکار از انبار مواد» on the treatment page, decisions/0241, owner's
 * ask 2026-11-07: settings scattered around a treatment merge into it). A rule still belongs to the clinic
 * (usage.ts, decisions/0096); this module only says which rules touch which treatment, so the treatment
 * page can edit them and «کم شدن خودکار از انبار» can say «استفاده در».
 *
 * Rules it guarantees:
 * - a kit touches a treatment when its appointment type is owned by the treatment (appointment_types.service_id,
 *   decisions/0209) or listed in the treatment's working definition (its draft, else its published version,
 *   the same reading as «استفاده در» elsewhere, links.ts);
 * - an action rule touches a treatment when its action code is one of the treatment's own actions
 *   (decisions/0288, «یادداشت» aside), added by one of its session templates (decisions/0227) or listed in the
 *   retired `actions` list of a version made before 0288;
 * - a general (shared) type is marked `owned: false`, so the page can say its kit reaches every treatment.
 * Never: write rules (usage.ts does), or read another clinic's treatments, types or rules.
 */
import { db } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { NOTE, type ActionDef } from '../clinical/catalogue.js';
import { clinicActions, treatmentActionsOf } from '../services/ownActions.js';
import type { ServiceRef } from '../services/links.js';
import { clinicRules, type UsageRule } from './usage.js';

/** An appointment type as the treatment page lists it: its code, name and whether this treatment owns it. */
export interface RuleType { id: number; code: string; name: string; owned: boolean }

/** A choice field of an action that a rule may condition on (the only kind: its values are fixed codes). */
export interface ConditionField { key: string; label: string; options: Array<{ value: string; label: string }> }

/** The rules that touch one treatment, grouped the way its page shows them. */
export interface TreatmentUsageRules {
    kits: Array<{ type: RuleType; rules: UsageRule[] }>;
    actions: Array<{ code: string; label: string; fields: ConditionField[]; rules: UsageRule[] }>;
}

/** What one treatment reaches: the types it may book and the actions its sessions record. */
interface Scope { id: number; name: string; typeIds: Set<number>; actionCodes: Set<string> }

const JAW_OPTIONS = [{ value: 'upper', label: 'فک بالا' }, { value: 'lower', label: 'فک پایین' }, { value: 'both', label: 'هر دو فک' }];

/** The fields of an action a rule may condition on: choice, multi and jaw, whose values are codes, never free text. Pure. */
export function conditionFields(action: ActionDef): ConditionField[] {
    return action.fields.filter((f) => f.type === 'choice' || f.type === 'multi' || f.type === 'jaw').map((f) => ({ key: f.key, label: f.label, options: f.type === 'jaw' ? JAW_OPTIONS : f.options }));
}

/** The action codes a definition uses: its own actions, its templates' actions and the retired `actions` list. Pure. */
function actionCodesOf(definition: Record<string, unknown>): Set<string> {
    const codes = new Set<string>((treatmentActionsOf(definition).own ?? []).map((a) => a.code).filter((c) => c !== NOTE));
    const templates = Array.isArray(definition.session_templates) ? (definition.session_templates as Array<{ actions?: Array<{ code?: unknown }> }>) : [];
    for (const t of templates) for (const a of t.actions ?? []) if (typeof a.code === 'string') codes.add(a.code);
    for (const code of treatmentActionsOf(definition).listed) codes.add(code);
    return codes;
}

/** Every treatment of the clinic with the types and action codes it reaches. */
async function treatmentScopes(clinicId: number): Promise<{ scopes: Scope[]; types: Array<{ id: number; code: string; name: string; service_id: number | null }> }> {
    const [services, versions, types] = await Promise.all([
        db().selectFrom('services').select(['id', 'name', 'current_version_id']).where('clinic_id', '=', clinicId).orderBy('name').execute(),
        db().selectFrom('service_versions').select(['id', 'service_id', 'status', 'definition']).where('clinic_id', '=', clinicId).where('status', 'in', ['draft', 'published']).execute(),
        db().selectFrom('appointment_types').select(['id', 'code', 'name', 'service_id']).where('clinic_id', '=', clinicId).orderBy('sort').execute(),
    ]);
    const scopes = services.map((s) => {
        const v = versions.find((x) => x.service_id === s.id && x.status === 'draft') ?? versions.find((x) => x.id === s.current_version_id);
        const d = v ? readJson<Record<string, unknown>>(v.definition, {}) : {};
        const listed = new Set(Array.isArray(d.appointment_types) ? (d.appointment_types as string[]) : []);
        const typeIds = new Set(types.filter((t) => t.service_id === s.id || listed.has(t.code)).map((t) => t.id));
        return { id: s.id, name: s.name, typeIds, actionCodes: actionCodesOf(d) };
    });
    return { scopes, types };
}

/** Whether a rule touches a scope: its kit's type among the scope's, or its action among the scope's codes. Pure. */
const touches = (r: UsageRule, s: Scope) => (r.source === 'kit' ? r.appointment_type_id !== null && s.typeIds.has(r.appointment_type_id) : r.action_code !== null && s.actionCodes.has(r.action_code));

/**
 * The rules that apply to one treatment, grouped by its appointment types (owned first, then the general ones
 * it lists; each with its kit lines, possibly none) and by the actions its sessions record (each with its
 * action rules, possibly none, and the fields a condition may use). An action a template names but the
 * catalogue no longer offers is listed by its code. Result empty-grouped, never null. No side effects.
 */
export async function treatmentUsageRules(clinicId: number, serviceId: number): Promise<TreatmentUsageRules> {
    const [{ scopes, types }, rules, catalogue] = await Promise.all([treatmentScopes(clinicId), clinicRules(clinicId), clinicActions(db(), clinicId)]);
    const scope = scopes.find((s) => s.id === serviceId) ?? { id: serviceId, name: '', typeIds: new Set<number>(), actionCodes: new Set<string>() };
    const kits = types
        .filter((t) => scope.typeIds.has(t.id))
        .sort((a, b) => Number(b.service_id === serviceId) - Number(a.service_id === serviceId))
        .map((t) => ({ type: { id: t.id, code: t.code, name: t.name, owned: t.service_id === serviceId }, rules: rules.filter((r) => r.source === 'kit' && r.appointment_type_id === t.id) }));
    const actions = [...scope.actionCodes].map((code) => {
        const def = catalogue.find((a) => a.code === code);
        return { code, label: def?.label ?? code, fields: def ? conditionFields(def) : [], rules: rules.filter((r) => r.source === 'action' && r.action_code === code) };
    });
    return { kits, actions };
}

/**
 * «استفاده در» for «کم شدن خودکار از انبار»: for each rule id, the treatments it touches, by name. A kit on a general
 * type lists every treatment that books that type. No side effects.
 */
export async function rulesUse(clinicId: number): Promise<Record<number, ServiceRef[]>> {
    const [{ scopes }, rules] = await Promise.all([treatmentScopes(clinicId), clinicRules(clinicId)]);
    return Object.fromEntries(rules.map((r) => [r.id, scopes.filter((s) => touches(r, s)).map((s) => ({ id: s.id, name: s.name }))]));
}
