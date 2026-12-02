/**
 * «مسیر درمان» (decisions/0241, owner's ask 2026-11-07): a treatment's process as one table, each stage with
 * what the practice needs to run it, read from where each thing lives: the stage itself (kind, role, interval,
 * appointment type) from the process's published graph, the appointment type's duration from the clinic's
 * types and the material kit from the stock rules of that type (inventory/usage.ts, decisions/0096). The
 * patient's advice belongs to the visits now (treatmentAdvice.ts, decisions/0289), not to the stages.
 *
 * Rules it guarantees:
 * - a pure read, one query per table, every one filtered by the clinic;
 * - the process is the one the treatment's working definition names (its draft, else its published version,
 *   as «استفاده در» reads it), shown from that process's published version; a process not yet published, or
 *   none, gives an empty path;
 * - a stage's kit is the kit of its appointment type, so changing the kit on «انبار» changes every stage that
 *   books that type.
 * Never: write anything; read another clinic's process or rules.
 */
import { db } from '../../db/index.js';
import { readJson } from '../../db/json.js';
import { HttpError } from '../../lib/errors.js';
import { STAGE_ROLES, type Graph } from '../bpms/graph.js';

/** One stock line a stage's appointment type takes at the signature. */
export interface PathKitLine { item: string; qty: number; qty_mode: string }

/** One row of «مسیر درمان». */
export interface PathStage {
    key: string;
    label: string;
    kind: string;
    role: string;
    role_label: string;
    appointment_type: { code: string; name: string; duration_min: number } | null;
    interval: { min_days: number; max_days: number } | null;
    kit: PathKitLine[];
}

/** The treatment's process (its published version) and its stages in graph order. */
export interface TreatmentPath {
    process: { id: number; name: string; version: number } | null;
    stages: PathStage[];
}

/** The path of one treatment. Throws HttpError 404 for another clinic's treatment. No side effects. */
export async function treatmentPath(clinicId: number, serviceId: number): Promise<TreatmentPath> {
    const code = await processCodeOf(clinicId, serviceId);
    const process = code ? await publishedProcess(clinicId, code) : null;
    if (!process) return { process: null, stages: [] };
    const [types, kits] = await Promise.all([clinicTypes(clinicId), kitRules(clinicId)]);
    return {
        process: { id: process.id, name: process.name, version: process.version },
        stages: process.graph.stages.map((s) => {
            const type = s.appointment_type ? types.get(s.appointment_type) ?? null : null;
            return {
                key: s.key,
                label: s.label,
                kind: s.kind,
                role: s.role,
                role_label: STAGE_ROLES[s.role] ?? s.role,
                appointment_type: type ? { code: type.code, name: type.name, duration_min: type.duration_min } : null,
                interval: s.interval ?? null,
                kit: type ? kits.get(type.id) ?? [] : [],
            };
        }),
    };
}

/** The process code of the treatment's working definition (draft, else published), or null without one. */
async function processCodeOf(clinicId: number, serviceId: number): Promise<string | null> {
    const service = await db().selectFrom('services').select(['id', 'current_version_id']).where('id', '=', serviceId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!service) throw new HttpError(404);
    const versions = await db().selectFrom('service_versions').select(['id', 'status', 'definition']).where('service_id', '=', serviceId).where('clinic_id', '=', clinicId).where('status', 'in', ['draft', 'published']).execute();
    const working = versions.find((v) => v.status === 'draft') ?? versions.find((v) => v.id === service.current_version_id);
    return working ? readJson<{ process?: string }>(working.definition, {}).process ?? null : null;
}

async function publishedProcess(clinicId: number, code: string): Promise<{ id: number; name: string; version: number; graph: Graph } | null> {
    const row = await db()
        .selectFrom('process_definitions as d')
        .innerJoin('process_versions as v', 'v.id', 'd.current_version_id')
        .select(['d.id', 'd.name', 'v.version_no', 'v.graph'])
        .where('d.clinic_id', '=', clinicId)
        .where('d.code', '=', code)
        .executeTakeFirst();
    if (!row) return null;
    const graph = readJson<Graph | null>(row.graph, null);
    return graph ? { id: row.id, name: row.name, version: row.version_no, graph } : null;
}

async function clinicTypes(clinicId: number) {
    const rows = await db().selectFrom('appointment_types').select(['id', 'code', 'name', 'duration_min']).where('clinic_id', '=', clinicId).execute();
    return new Map(rows.map((t) => [t.code, t]));
}

/** Active kit rules by appointment type id, each with the item's name (decisions/0096). */
async function kitRules(clinicId: number): Promise<Map<number, PathKitLine[]>> {
    const rows = await db()
        .selectFrom('usage_rules as r')
        .innerJoin('inventory_items as i', 'i.id', 'r.item_id')
        .select(['r.appointment_type_id', 'i.name', 'i.usage_unit', 'r.qty', 'r.qty_mode'])
        .where('r.clinic_id', '=', clinicId)
        .where('r.source', '=', 'kit')
        .where('r.is_active', '=', 1)
        .orderBy('r.id')
        .execute();
    const out = new Map<number, PathKitLine[]>();
    for (const r of rows) {
        if (!r.appointment_type_id) continue;
        const list = out.get(r.appointment_type_id) ?? [];
        list.push({ item: `${r.name} (${r.usage_unit})`, qty: Number(r.qty), qty_mode: r.qty_mode });
        out.set(r.appointment_type_id, list);
    }
    return out;
}
