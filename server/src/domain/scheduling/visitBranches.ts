/**
 * Which branch of dentistry («ارتودنسی»، «ترمیمی»…) each visit and each doctor belongs to, for the
 * calendar's branch filter (decisions/0206, owner's ask 2026-11-02: «همه نوبت‌ها مربوط به همه درمان‌ها
 * نمایش داده می‌شن»).
 *
 * Rules it guarantees:
 * - a visit booked for a treatment's stage takes that treatment's branch;
 * - any other visit takes its appointment type's owner treatment's branch (decisions/0209), else the
 *   branch of the services whose published definition lists the type, when they all agree; a type no service lists, or one shared by several
 *   branches (a consultation), is «عمومی»;
 * - a doctor's branches are those of the appointment types they take («پزشکان»).
 * Never: change a record, or read another clinic's services.
 */
import { db } from '../../db/index.js';
import { readDefinition } from '../services/store.js';
import { BRANCHES, type Branch } from '../services/branches.js';

/** The branch a visit counts under when nothing more specific is known. */
export const GENERAL: Branch = 'general';

const isBranch = (v: string | null | undefined): v is Branch => !!v && v in BRANCHES;

/**
 * Each appointment type's branch, by type id, from the clinic's published services. A type listed by
 * services of more than one branch is «عمومی». No side effects.
 */
export async function typeBranches(clinicId: number): Promise<Map<number, Branch>> {
    const [services, types] = await Promise.all([
        db()
            .selectFrom('services as s')
            .innerJoin('service_versions as v', 'v.id', 's.current_version_id')
            .select(['s.category', 'v.definition'])
            .where('s.clinic_id', '=', clinicId)
            .where('s.is_active', '=', 1)
            .execute(),
        db().selectFrom('appointment_types as t').leftJoin('services as o', 'o.id', 't.service_id').select(['t.id', 't.code', 'o.category as owner_branch']).where('t.clinic_id', '=', clinicId).execute(),
    ]);
    const byCode = new Map<string, Set<Branch>>();
    for (const s of services) {
        if (!isBranch(s.category)) continue;
        for (const code of readDefinition(s.definition).appointment_types ?? []) {
            byCode.set(code, (byCode.get(code) ?? new Set()).add(s.category));
        }
    }
    const out = new Map<number, Branch>();
    for (const t of types) {
        const found = byCode.get(t.code);
        out.set(t.id, isBranch(t.owner_branch) ? t.owner_branch : found?.size === 1 ? [...found][0] : GENERAL);
    }
    return out;
}

/** A visit's branch: its treatment's when booked for one, else its type's. */
export function visitBranch(treatmentBranch: string | null, typeId: number, byType: Map<number, Branch>): Branch {
    return isBranch(treatmentBranch) ? treatmentBranch : byType.get(typeId) ?? GENERAL;
}

/** Each active doctor's branches, from the appointment types they take, by staff id. No side effects. */
export async function doctorBranches(clinicId: number, byType: Map<number, Branch>): Promise<Map<number, Set<Branch>>> {
    const rows = await db().selectFrom('clinician_types').select(['staff_id', 'appointment_type_id']).where('clinic_id', '=', clinicId).execute();
    const out = new Map<number, Set<Branch>>();
    for (const r of rows) out.set(r.staff_id, (out.get(r.staff_id) ?? new Set()).add(byType.get(r.appointment_type_id) ?? GENERAL));
    return out;
}
