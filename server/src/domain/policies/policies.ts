/**
 * Reading and writing a clinic's policies: the value that applies to a service or an appointment type, with the
 * clinic's value and the default (registry.ts) behind it.
 * Rules it guarantees: a stored value is checked against its policy's schema before it is used, and only the
 * scopes a policy names may override it.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { POLICIES, POLICY_KEYS, type OverrideKind, type PolicyKey, type PolicyScope, type PolicyValue } from './registry.js';

export interface PolicyContext {
    serviceId?: number | null;
    appointmentTypeId?: number | null;
}

/**
 * A stored value checked against its policy's schema, or undefined. The driver hands a JSON column
 * back already decoded when it holds a string ('on', not '"on"'), and as text otherwise, so both
 * readings are tried; found with the dictation switch (decisions/0121), the first string policy read.
 */
function storedValue<K extends PolicyKey>(key: K, raw: unknown): PolicyValue<K> | undefined {
    const readings = typeof raw === 'string' ? [readJson(raw, undefined), raw] : [raw];
    for (const r of readings) {
        const parsed = POLICIES[key].schema.safeParse(r);
        if (r !== undefined && parsed.success) return parsed.data as PolicyValue<K>;
    }
    return undefined;
}

/** The value that applies: appointment type, then service, then clinic, then the system default. */
export async function policy<K extends PolicyKey>(clinicId: number, key: K, ctx: PolicyContext = {}, conn: Conn = db()): Promise<PolicyValue<K>> {
    const rows = await conn.selectFrom('policy_values').select(['scope', 'scope_id', 'value']).where('clinic_id', '=', clinicId).where('key', '=', key).execute();
    const pick = (scope: PolicyScope, id: number | null | undefined) => (id === undefined || id === null ? undefined : rows.find((r) => r.scope === scope && r.scope_id === id));
    const row = pick('appointment_type', ctx.appointmentTypeId) ?? pick('service', ctx.serviceId) ?? pick('clinic', 0);
    const stored = row ? storedValue(key, row.value) : undefined;
    if (stored !== undefined) return stored;
    return structuredClone(POLICIES[key].default) as PolicyValue<K>;
}

/** All clinic-level values (with defaults filled in), for the settings page. */
export async function clinicPolicies(clinicId: number): Promise<Record<PolicyKey, unknown>> {
    const rows = await db().selectFrom('policy_values').select(['key', 'value']).where('clinic_id', '=', clinicId).where('scope', '=', 'clinic').execute();
    const out = {} as Record<PolicyKey, unknown>;
    for (const k of POLICY_KEYS) {
        const row = rows.find((r) => r.key === k);
        out[k] = (row ? storedValue(k, row.value) : undefined) ?? structuredClone(POLICIES[k].default);
    }
    return out;
}

/**
 * The value that applied at `at` (decisions/0271), by the same scope order as `policy`, read from `policy_history`:
 * for each scope the newest row at or before `at`; a scope cleared by then (value null) falls through to the next.
 * Used to show which value a past decision followed. No side effects.
 */
export async function policyAt<K extends PolicyKey>(clinicId: number, key: K, ctx: PolicyContext, at: Date, conn: Conn = db()): Promise<PolicyValue<K>> {
    const rows = await conn.selectFrom('policy_history').select(['scope', 'scope_id', 'value', 'effective_from', 'id']).where('clinic_id', '=', clinicId).where('key', '=', key).where('effective_from', '<=', at).orderBy('effective_from', 'desc').orderBy('id', 'desc').execute();
    const pick = (scope: PolicyScope, id: number | null | undefined) => {
        if (id === undefined || id === null) return undefined;
        const row = rows.find((r) => r.scope === scope && r.scope_id === id);
        return row && row.value !== null ? storedValue(key, row.value) : undefined;
    };
    const found = pick('appointment_type', ctx.appointmentTypeId) ?? pick('service', ctx.serviceId) ?? pick('clinic', 0);
    return found !== undefined ? found : (structuredClone(POLICIES[key].default) as PolicyValue<K>);
}

/**
 * Set (or with value null, clear) a policy at a scope. Validated and audited; applies to decisions made afterwards,
 * never to what a contract or an offer already froze (owner's decision 2026-11-08). Each change is also a row of
 * `policy_history`, in the same transaction, so `policyAt` can tell what applied on any day (decisions/0271).
 */
export async function setPolicy(clinicId: number, scope: PolicyScope, scopeId: number, key: PolicyKey, value: unknown, userId: number | null): Promise<void> {
    const def = POLICIES[key];
    if (!(def.scopes as readonly string[]).includes(scope)) throw ValidationError.of(key, 'این سیاست در این سطح قابل تنظیم نیست.');
    const id = scope === 'clinic' ? 0 : scopeId;
    if (value === null) {
        if (scope === 'clinic') throw ValidationError.of(key, 'سیاست مطب نمی‌تواند خالی باشد.');
        await transaction(async (tx) => {
            await tx.deleteFrom('policy_values').where('clinic_id', '=', clinicId).where('scope', '=', scope).where('scope_id', '=', id).where('key', '=', key).execute();
            await tx.insertInto('policy_history').values({ clinic_id: clinicId, scope, scope_id: id, key, value: null, set_by: userId }).execute();
            await audit('policy.cleared', null, { key, scope, scope_id: id }, tx);
        });
        return;
    }
    const parsed = def.schema.safeParse(value);
    if (!parsed.success) throw ValidationError.of(key, 'مقدار این سیاست معتبر نیست.');
    await transaction(async (tx) => {
        await tx
            .insertInto('policy_values')
            .values({ clinic_id: clinicId, scope, scope_id: id, key, value: toJson(parsed.data), updated_by: userId })
            .onDuplicateKeyUpdate({ value: toJson(parsed.data), updated_by: userId, updated_at: new Date() })
            .execute();
        await tx.insertInto('policy_history').values({ clinic_id: clinicId, scope, scope_id: id, key, value: toJson(parsed.data), set_by: userId }).execute();
        await audit('policy.set', null, { key, scope, scope_id: id, value: parsed.data }, tx);
    });
}

/** May this person bypass that kind of rule (with a reason) in their clinic? */
export async function canOverride(user: AuthUser, kind: OverrideKind): Promise<boolean> {
    if (!user.clinic) return false;
    if (user.clinic.role === 'owner') return true;
    const roles = (await policy(user.clinic.clinicId, 'override.roles'))[kind] as string[];
    return roles.includes(user.clinic.role);
}
