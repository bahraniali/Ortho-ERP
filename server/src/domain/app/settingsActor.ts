/**
 * The lab actor for the patient app's settings and packages, and who may manage them.
 * Rules it guarantees: only an owner or a doctor may change settings and packages; a secretary may read them.
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import type { AuthUser } from '../identity/users.js';
import type { LabActor } from '../lab/client.js';
import { DOCTOR_ROLES } from '../identity/roles.js';

/**
 * The lab actor for app settings and packages: the lab keys them by doctor, so the call is made for
 * the acting clinician, or (for a non-clinician owner) for the clinic owner's clinician row, else the
 * clinic's first active clinician. `role` is what the lab checks: owner/doctor may change settings and
 * packages, a secretary may not.
 */
export async function settingsActor(user: AuthUser): Promise<LabActor> {
    const m = user.clinic;
    if (!m) throw new HttpError(403);
    const role: LabActor['role'] = m.role === 'owner' ? 'owner' : m.isClinician ? 'doctor' : 'secretary';
    let doctor = m.isClinician ? { mobile: user.mobile, name: user.name } : null;
    if (!doctor) {
        const row = await db()
            .selectFrom('staff as s')
            .innerJoin('users as u', 'u.id', 's.user_id')
            .select(['u.mobile', 'u.name', 's.role'])
            .where('s.clinic_id', '=', m.clinicId)
            .where('s.is_active', '=', 1)
            .where('s.is_clinician', '=', 1)
            // A provider who is not a doctor (an assistant, decisions/0312) is never this clinic's doctor outside it.
            .where('s.role', 'in', DOCTOR_ROLES)
            .orderBy((eb) => eb.case().when('s.role', '=', 'owner').then(0).else(1).end())
            .orderBy('s.id')
            .executeTakeFirst();
        if (!row) throw new HttpError(422, 'این مطب پزشکی ندارد؛ ابتدا در «همکاران مطب» یک پزشک تعریف کنید.');
        doctor = { mobile: row.mobile, name: row.name };
    }
    return { clinic: { id: m.clinicId, name: m.clinicName }, doctor, role, actorName: user.name };
}

/** May this person change app settings and buy packages? (The lab enforces the same rule.) */
export const managesApp = (user: AuthUser): boolean => !!user.clinic && (user.clinic.role === 'owner' || user.clinic.role === 'clinician' || user.clinic.isClinician);
