/**
 * The signed-in staff member as every request sees them: their user row, their membership in the current clinic
 * (role, clinician or not) and their permissions.
 */
import { db } from '../../db/index.js';
import { staffPermissions } from './permissions.js';
import { DOCTOR_ROLES, type Permission, type Role } from './roles.js';

export interface Membership {
    staffId: number;
    clinicId: number;
    clinicName: string;
    role: Role;
    /**
     * A doctor of the clinic: a provider whose role is «پزشک» or «مدیر مطب». It carries a doctor's powers (approving,
     * the medical history, lab orders, letters) and identity outside (Ortho.ir, Space, the patient app).
     */
    isClinician: boolean;
    /**
     * Takes appointments and earns from treatments (`staff.is_clinician`): every doctor, and since decisions/0312 an
     * assistant the manager marks as provider (a photographer, a hygienist), without a doctor's powers.
     */
    isProvider: boolean;
}

export interface AuthUser {
    id: number;
    name: string;
    mobile: string;
    isActive: boolean;
    isPlatformAdmin: boolean;
    memberships: Membership[];
    /** The clinic this session works in; every clinic query is scoped to it. */
    clinic: Membership | null;
    permissions: Set<Permission>;
    can(p: Permission): boolean;
}

export async function loadAuthUser(userId: number, clinicId?: number | null): Promise<AuthUser | null> {
    const u = await db().selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirst();
    if (!u) return null;
    const rows = await db()
        .selectFrom('staff as s')
        .innerJoin('clinics as c', 'c.id', 's.clinic_id')
        .select(['s.id', 's.clinic_id', 's.role', 's.is_clinician', 'c.name'])
        .where('s.user_id', '=', userId)
        .where('s.is_active', '=', 1)
        // Temporary support ends by itself (decisions/0123).
        .where((eb) => eb.or([eb('s.access_until', 'is', null), eb('s.access_until', '>', new Date())]))
        .where('c.is_active', '=', 1)
        .orderBy('c.name')
        .execute();
    const memberships: Membership[] = rows.map((r) => ({ staffId: r.id, clinicId: r.clinic_id, clinicName: r.name, role: r.role as Role, isClinician: !!r.is_clinician && DOCTOR_ROLES.includes(r.role as Role), isProvider: !!r.is_clinician }));
    // The session's clinic, else the one the person worked in last, else the first by name (decisions/0388: a fresh
    // sign-in used to land on the alphabetically first clinic whatever the person had been doing).
    const clinic = memberships.find((m) => m.clinicId === clinicId) ?? memberships.find((m) => m.clinicId === u.last_clinic_id) ?? memberships[0] ?? null;
    // The clinic's own version of the role plus this person's exceptions (decisions/0045).
    const permissions = clinic ? await staffPermissions(clinic.clinicId, clinic.staffId, clinic.role) : new Set<Permission>();
    return {
        id: u.id,
        name: u.name,
        mobile: u.mobile,
        isActive: !!u.is_active,
        isPlatformAdmin: !!u.is_platform_admin,
        memberships,
        clinic,
        permissions,
        can: (p) => permissions.has(p),
    };
}
