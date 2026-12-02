/**
 * A treatment's session forms belong to its visits (decisions/0287, owner's ask 2026-11-09 to merge the
 * scattered treatment settings): a form names the visit (appointment type code) it is filled in, so the
 * treatment page shows each visit with its form, and the session of that visit offers it first.
 *
 * Rules it guarantees:
 * - a form only names one of its treatment's visits: its own types or the general ones its definition
 *   lists; a form that names any other visit (copied from another treatment, or a ready form whose visit
 *   the clinic lacks) loses the link and is offered at every session again;
 * - a form without a visit is linked to the ready visit of its ready treatment (readyTemplates.ts
 *   READY_VISITS), else to the treatment's one visit of the same name;
 * - the treatment's published version and draft are both updated in place: a form only shapes later
 *   sessions (decisions/0227), so this never changes a record.
 * Never: change a form's questions or actions, a visit type, or another clinic's treatments.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { READY_VISITS } from './readyTemplates.js';

interface FormRow { key: string; name: string; visit?: string }

/** The link each form should have, given the treatment's visits. Pure. */
export function linkedForms<T extends FormRow>(forms: T[], visits: Array<{ code: string; name: string }>, ready: Record<string, string> = {}): T[] {
    const codes = new Set(visits.map((v) => v.code));
    return forms.map((f) => {
        if (f.visit && codes.has(f.visit)) return f;
        const { visit: _gone, ...rest } = f;
        const byReady = ready[f.key];
        const byName = visits.filter((v) => v.name.trim() === f.name.trim());
        const visit = byReady && codes.has(byReady) ? byReady : byName.length === 1 ? byName[0].code : undefined;
        return (visit ? { ...rest, visit } : rest) as T;
    });
}

/**
 * Link every form of the clinic's treatments to its visit (see the module's rules). Inputs: a connection (a
 * transaction when the caller just added treatments or forms) and the clinic. Result: versions changed. No
 * audit: it only files what the treatments already hold.
 */
export async function linkFormsToVisits(conn: Conn, clinicId: number): Promise<number> {
    const [services, versions, types] = await Promise.all([
        conn.selectFrom('services').select(['id', 'code', 'current_version_id']).where('clinic_id', '=', clinicId).execute(),
        conn.selectFrom('service_versions').select(['id', 'service_id', 'status', 'definition']).where('clinic_id', '=', clinicId).where('status', 'in', ['draft', 'published']).execute(),
        conn.selectFrom('appointment_types').select(['code', 'name', 'service_id']).where('clinic_id', '=', clinicId).execute(),
    ]);
    let changed = 0;
    for (const v of versions) {
        const s = services.find((x) => x.id === v.service_id);
        if (!s || (v.status === 'published' && v.id !== s.current_version_id)) continue;
        const def = readJson<{ appointment_types?: string[]; session_templates?: FormRow[] }>(v.definition, {});
        const forms = def.session_templates ?? [];
        if (!forms.length) continue;
        const listed = new Set(def.appointment_types ?? []);
        const visits = types.filter((t) => t.service_id === s.id || (t.service_id === null && listed.has(t.code)));
        const next = linkedForms(forms, visits, READY_VISITS[s.code]);
        if (JSON.stringify(next) === JSON.stringify(forms)) continue;
        await conn.updateTable('service_versions').set({ definition: toJson({ ...def, session_templates: next }) }).where('id', '=', v.id).execute();
        changed++;
    }
    return changed;
}

/** Run `linkFormsToVisits` for every clinic, at start (decisions/0287). Result: versions changed. */
export async function linkEveryClinicsForms(): Promise<number> {
    const clinics = await db().selectFrom('clinics').select('id').execute();
    let changed = 0;
    for (const c of clinics) changed += await transaction((tx) => linkFormsToVisits(tx, c.id));
    return changed;
}
