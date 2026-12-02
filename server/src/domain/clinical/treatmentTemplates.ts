/**
 * A treatment's session templates at the session (decisions/0227): which templates a session offers, the
 * words of a recorded template form, and the one-time move of the old clinic and doctor templates
 * («تنظیم‌های پیش‌فرض بالینی مطب», decisions/0060) into the treatments.
 *
 * Rules it guarantees:
 * - a session offers only its treatment's templates, from the treatment's current published version, so a
 *   template changed today shapes the next session and never rewrites a recorded one; a session without a
 *   treatment offers none;
 * - a recorded template form reads with the version it was written with (`service_version_id`).
 * Never: read another clinic's treatments, or change a recorded action.
 */
import { db, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { logger } from '../../lib/logger.js';
import { treatmentActionsOf, type TreatmentActions } from '../services/ownActions.js';
import type { ActionDef } from './catalogue.js';
import { isTemplateCode, sessionTemplatesSchema, templateAction, TEMPLATE_PREFIX, type SessionTemplate } from './templateShape.js';

/**
 * The templates a session offers, the treatment version they come from, the treatment's code and its own
 * actions (decisions/0288) from the same version (null without a treatment).
 */
export interface TreatmentTemplates {
    versionId: number | null;
    serviceCode: string | null;
    templates: SessionTemplate[];
    actions: TreatmentActions | null;
}

export const NO_TEMPLATES: TreatmentTemplates = { versionId: null, serviceCode: null, templates: [], actions: null };

/** The templates of a stored definition; none when it has none or no longer parses. Pure. */
export function templatesOf(definition: unknown): SessionTemplate[] {
    const parsed = sessionTemplatesSchema.safeParse(readJson<{ session_templates?: unknown }>(definition, {}).session_templates ?? []);
    return parsed.success ? parsed.data : [];
}

/** The template forms of a list, as actions (templates with only catalogue actions have none). Pure. */
export const templateActions = (templates: SessionTemplate[]): ActionDef[] => templates.filter((t) => t.fields.length > 0).map(templateAction);

/** The templates and own actions of a treatment's current published version. No side effects. */
export async function treatmentTemplates(conn: Conn, clinicId: number, treatmentId: number | null): Promise<TreatmentTemplates> {
    if (!treatmentId) return NO_TEMPLATES;
    const r = await conn
        .selectFrom('patient_treatments as t')
        .innerJoin('services as s', 's.id', 't.service_id')
        .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['v.id', 'v.definition', 's.code'])
        .where('t.id', '=', treatmentId)
        .where('t.clinic_id', '=', clinicId)
        .executeTakeFirst();
    return r ? { versionId: r.id, serviceCode: r.code, templates: templatesOf(r.definition), actions: treatmentActionsOf(r.definition) } : NO_TEMPLATES;
}

/**
 * The actions of several treatment versions, by version id, for reading recorded actions: their own actions
 * (decisions/0288) and their template forms. No side effects.
 */
export async function templateDefsOf(conn: Conn, clinicId: number, versionIds: number[]): Promise<Map<number, ActionDef[]>> {
    const out = new Map<number, ActionDef[]>();
    const ids = [...new Set(versionIds)];
    if (!ids.length) return out;
    const rows = await conn.selectFrom('service_versions').select(['id', 'definition']).where('clinic_id', '=', clinicId).where('id', 'in', ids).execute();
    for (const r of rows) out.set(r.id, [...(treatmentActionsOf(r.definition).own ?? []), ...templateActions(templatesOf(r.definition))]);
    return out;
}

/**
 * The clinic's active treatments whose published templates have a form, with those templates: what a
 * doctor may set their own defaults for (decisions/0228). No side effects.
 */
export async function clinicTemplates(conn: Conn, clinicId: number): Promise<Array<{ code: string; name: string; templates: SessionTemplate[] }>> {
    const rows = await conn
        .selectFrom('services as s')
        .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['s.code', 's.name', 'v.definition'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_active', '=', 1)
        .orderBy('s.sort')
        .orderBy('s.name')
        .execute();
    return rows.map((r) => ({ code: r.code, name: r.name, templates: [...templatesOf(r.definition).filter((t) => t.fields.length > 0), ...formsAsTemplates(treatmentActionsOf(r.definition).own ?? [])] })).filter((r) => r.templates.length > 0);
}

/**
 * The treatment's actions that were visit forms (decisions/0296: a form's fields became an action under its form
 * code), as templates, so the doctor's own starting values per form (decisions/0228) keep their place. Pure.
 */
function formsAsTemplates(own: ActionDef[]): SessionTemplate[] {
    return own.filter((a) => isTemplateCode(a.code) && a.fields.length > 0).map((a) => ({ key: a.code.slice(TEMPLATE_PREFIX.length), name: a.label.slice(0, 60), fields: a.fields, actions: [] }));
}

/** Where the old templates go: the clinic's fixed orthodontics, else its first orthodontic treatment. */
async function targetService(conn: Conn, clinicId: number) {
    return conn
        .selectFrom('services as s')
        .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
        .select(['s.id', 'v.id as version_id', 'v.definition'])
        .where('s.clinic_id', '=', clinicId)
        .where((eb) => eb.or([eb('s.code', '=', 'ortho_fixed'), eb('s.category', '=', 'ortho')]))
        .orderBy((eb) => eb.case().when('s.code', '=', 'ortho_fixed').then(0).else(1).end())
        .orderBy('s.sort')
        .executeTakeFirst();
}

/**
 * Move the old templates of each clinic's and doctor's clinical preferences into the clinic's fixed
 * orthodontics (decisions/0227; they were orthodontic: wire, elastic, aligner). A doctor's template keeps
 * the doctor's name in its title. The current version and any draft are updated in place, since templates
 * only shape later sessions. Run at start; does nothing once moved. A clinic with no orthodontic treatment
 * keeps them where they were. Result: templates moved. Side effects: the preferences lose their templates.
 */
export async function moveSessionTemplates(): Promise<number> {
    const rows = await db().selectFrom('clinical_preferences as p').leftJoin('staff as st', 'st.id', 'p.staff_id').leftJoin('users as u', 'u.id', 'st.user_id').select(['p.clinic_id', 'p.staff_key', 'p.prefs', 'u.name']).execute();
    let moved = 0;
    for (const r of rows) {
        const prefs = readJson<{ templates?: Array<{ name: string; actions: SessionTemplate['actions'] }> }>(r.prefs, {});
        if (!prefs.templates?.length) continue;
        const target = await targetService(db(), r.clinic_id);
        if (!target) {
            logger.warn(`clinic ${r.clinic_id}: no orthodontic treatment to take its session templates; left in its preferences`);
            continue;
        }
        const old = prefs.templates.filter((t) => t.actions?.length);
        await db().transaction().execute(async (tx) => {
            const versions = await tx.selectFrom('service_versions').select(['id', 'definition']).where('service_id', '=', target.id).where((eb) => eb.or([eb('id', '=', target.version_id), eb('status', '=', 'draft')])).forUpdate().execute();
            for (const v of versions) {
                const d = readJson<Record<string, unknown>>(v.definition, {});
                const list = templatesOf(v.definition);
                for (const t of old) {
                    if (list.length >= 12) break;
                    let n = list.length + 1;
                    while (list.some((x) => x.key === `moved_${n}`)) n++;
                    const name = (r.name && r.staff_key ? `${t.name} (${r.name})` : t.name).slice(0, 60);
                    list.push({ key: `moved_${n}`, name, fields: [], actions: t.actions });
                }
                await tx.updateTable('service_versions').set({ definition: toJson({ ...d, session_templates: list }) }).where('id', '=', v.id).execute();
            }
            await tx.updateTable('clinical_preferences').set({ prefs: toJson({ ...prefs, templates: [] }) }).where('clinic_id', '=', r.clinic_id).where('staff_key', '=', r.staff_key).execute();
        });
        moved += old.length;
    }
    return moved;
}
