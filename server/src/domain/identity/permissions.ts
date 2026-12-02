/**
 * Each clinic's own permissions (decisions/0045): a clinic may change what each starter role may do,
 * and give any one person more or less than their role.
 *
 * Guarantees:
 * - a person's permissions are their role's list in this clinic (the clinic's version, else the
 *   default in roles.ts), plus what was granted to them, minus what was taken from them;
 * - the owner role always has every permission and owners have no exceptions, so a clinic can never
 *   lock itself out;
 * - nobody changes their own permissions, and nobody gives a permission they do not hold;
 * - every change is audited with what was added and removed.
 * Never: read or write another clinic's roles or people.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { readJson, toJson } from '../../db/json.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import { FIXED_ROLES, isPermission, isRole, PERMISSIONS, permissionsOf, ROLE_KEYS, type Permission, type Role } from './roles.js';
import type { AuthUser } from './users.js';

/** One person's exceptions to their role. */
export interface StaffExceptions {
    granted: Permission[];
    revoked: Permission[];
}

/** A role as this clinic has it. */
export interface ClinicRole {
    role: Role;
    permissions: Permission[];
    /** False while the clinic uses the starter list. */
    customized: boolean;
    /** The owner role is fixed: every permission. */
    editable: boolean;
}

const ALL = (): Set<Permission> => new Set(PERMISSIONS);
const ordered = (s: Iterable<Permission>): Permission[] => {
    const set = new Set(s);
    return PERMISSIONS.filter((p) => set.has(p));
};

/**
 * What one staff member may do in their clinic.
 * Inputs: the staff row's clinic, id and role. Result: the effective set. No side effects.
 */
export async function staffPermissions(clinicId: number, staffId: number, role: string, conn: Conn = db()): Promise<Set<Permission>> {
    if (role === 'owner') return ALL();
    // Ortho's temporary support sees and never changes, whatever the clinic set (decisions/0123).
    if (role === 'support') return permissionsOf('support');
    const [template, exceptions] = await Promise.all([
        conn.selectFrom('clinic_role_permissions').select('permissions').where('clinic_id', '=', clinicId).where('role', '=', role).executeTakeFirst(),
        conn.selectFrom('staff_permissions').select(['permission', 'granted']).where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).execute(),
    ]);
    const out = template ? new Set(readJson<string[]>(template.permissions, []).filter(isPermission)) : permissionsOf(role);
    for (const e of exceptions) {
        if (!isPermission(e.permission)) continue;
        if (e.granted) out.add(e.permission);
        else out.delete(e.permission);
    }
    return out;
}

/** Every starter role as this clinic has it, in roles.ts order. */
export async function clinicRoles(clinicId: number): Promise<ClinicRole[]> {
    const rows = await db().selectFrom('clinic_role_permissions').select(['role', 'permissions']).where('clinic_id', '=', clinicId).execute();
    const custom = new Map(rows.map((r) => [r.role, readJson<string[]>(r.permissions, []).filter(isPermission)]));
    return ROLE_KEYS.map((role) => {
        if (FIXED_ROLES.includes(role)) return { role, permissions: ordered(permissionsOf(role)), customized: false, editable: false };
        const list = custom.get(role);
        return { role, permissions: ordered(list ?? permissionsOf(role)), customized: !!list, editable: true };
    });
}

/** Each staff member's exceptions in this clinic, by staff id (people with none are left out). */
export async function staffExceptions(clinicId: number): Promise<Map<number, StaffExceptions>> {
    const rows = await db().selectFrom('staff_permissions').select(['staff_id', 'permission', 'granted']).where('clinic_id', '=', clinicId).execute();
    const out = new Map<number, StaffExceptions>();
    for (const r of rows) {
        if (!isPermission(r.permission)) continue;
        const e = out.get(r.staff_id) ?? { granted: [], revoked: [] };
        (r.granted ? e.granted : e.revoked).push(r.permission);
        out.set(r.staff_id, e);
    }
    for (const e of out.values()) {
        e.granted = ordered(e.granted);
        e.revoked = ordered(e.revoked);
    }
    return out;
}

/**
 * Set what a role may do in the manager's clinic; `null` goes back to the starter list.
 * Throws HttpError 403 (no staff.manage), ValidationError 'role' (unknown or the owner role),
 * 'permissions' (unknown permission, or one the manager does not hold).
 * Side effects: audit `permissions.role_changed` with the added and removed permissions.
 */
export async function setRolePermissions(manager: AuthUser, role: string, permissions: unknown[] | null): Promise<void> {
    const clinicId = managedClinic(manager);
    if (!isRole(role)) throw ValidationError.of('role', 'نقش معتبر نیست.');
    if (role === 'owner') throw ValidationError.of('role', 'دسترسی مدیر مطب همیشه کامل است و تغییر نمی‌کند.');
    if (FIXED_ROLES.includes(role)) throw ValidationError.of('role', 'دسترسی پشتیبانی موقت ثابت است و فقط دیدن را می‌دهد.');
    const next = permissions === null ? permissionsOf(role) : new Set(validPermissions(permissions));
    const before = new Set((await clinicRoles(clinicId)).find((r) => r.role === role)!.permissions);
    assertCanHand(manager, difference(next, before), difference(before, next));
    await transaction(async (tx) => {
        if (permissions === null) await tx.deleteFrom('clinic_role_permissions').where('clinic_id', '=', clinicId).where('role', '=', role).execute();
        else {
            const values = { permissions: toJson(ordered(next)), updated_by: manager.id, updated_at: new Date() };
            await tx.insertInto('clinic_role_permissions').values({ clinic_id: clinicId, role, ...values }).onDuplicateKeyUpdate(values).execute();
        }
        await audit('permissions.role_changed', null, { role, added: ordered(difference(next, before)), removed: ordered(difference(before, next)), reset: permissions === null }, tx);
    });
}

/**
 * Set one staff member's exceptions to their role: exactly the lists given, replacing the old ones.
 * A permission in both lists is refused; an exception equal to the role's own list is kept (the role
 * may change later). Throws HttpError 403 (no staff.manage), 404 (not this clinic's staff),
 * ValidationError 'staff' (oneself, or an owner), 'permissions' (unknown, in both lists, or not held).
 * Side effects: audit `permissions.staff_changed` with the old and new exceptions.
 */
export async function setStaffExceptions(manager: AuthUser, staffId: number, input: { granted?: unknown[]; revoked?: unknown[] }): Promise<void> {
    const clinicId = managedClinic(manager);
    const staff = await db().selectFrom('staff').select(['id', 'role']).where('id', '=', staffId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!staff) throw new HttpError(404);
    // Changing one's own access is how an account gets taken over; another manager does it (Core's rule too).
    if (staff.id === manager.clinic!.staffId) throw ValidationError.of('staff', 'دسترسی خودتان را نمی‌توانید تغییر دهید.');
    if (staff.role === 'owner') throw ValidationError.of('staff', 'دسترسی مدیر مطب همیشه کامل است.');
    if (staff.role === 'support') throw ValidationError.of('staff', 'دسترسی پشتیبانی موقت ثابت است و فقط دیدن را می‌دهد.');
    const granted = new Set(validPermissions(input.granted ?? []));
    const revoked = new Set(validPermissions(input.revoked ?? []));
    if ([...granted].some((p) => revoked.has(p))) throw ValidationError.of('permissions', 'یک دسترسی نمی‌تواند هم اضافه و هم کم شده باشد.');
    const old = (await staffExceptions(clinicId)).get(staffId) ?? { granted: [], revoked: [] };
    assertCanHand(manager, difference(granted, new Set(old.granted)), difference(revoked, new Set(old.revoked)));
    await transaction(async (tx) => {
        await tx.deleteFrom('staff_permissions').where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).execute();
        const rows = [...[...granted].map((p) => ({ p, g: 1 })), ...[...revoked].map((p) => ({ p, g: 0 }))];
        if (rows.length) {
            await tx
                .insertInto('staff_permissions')
                .values(rows.map(({ p, g }) => ({ clinic_id: clinicId, staff_id: staffId, permission: p, granted: g, updated_by: manager.id, updated_at: new Date() })))
                .execute();
        }
        await audit('permissions.staff_changed', { type: 'staff', id: staffId }, { before: old, after: { granted: ordered(granted), revoked: ordered(revoked) } }, tx);
    });
}

/**
 * The checks a non-owner manager passes before giving a role on «همکاران» (add or edit a staff
 * member), the same rules as setStaffExceptions: nobody changes their own role, and the move from
 * the old role's permissions to the new one's adds or takes away only what the manager holds.
 * Owners pass (they hold everything). `staffId` and `oldRole` are null for a new staff member.
 * Throws ValidationError 'role' (own row) or 'permissions' (not held). No side effects.
 * Why: «همکاران» wrote the role without these checks, so a delegated manager could make themselves
 * «مالی» or «پزشک» (security audit 2026-11-09).
 */
export async function assertMayGiveRole(manager: AuthUser, staffId: number | null, oldRole: Role | null, newRole: Role): Promise<void> {
    if (!manager.clinic || manager.clinic.role === 'owner') return;
    if (staffId === manager.clinic.staffId && oldRole !== newRole) throw ValidationError.of('role', 'نقش خودتان را نمی‌توانید تغییر دهید.');
    const before = staffId !== null && oldRole ? await staffPermissions(manager.clinic.clinicId, staffId, oldRole) : new Set<Permission>();
    const after = await staffPermissions(manager.clinic.clinicId, staffId ?? 0, newRole);
    assertCanHand(manager, difference(after, before), difference(before, after));
}

/**
 * Whether a manager may set a colleague's password: setting it is signing in as that person, so a
 * non-owner may do it only for someone who can do nothing the manager cannot (security audit
 * 2026-11-09). Owners always may; one's own row always may.
 * Throws ValidationError 'password'. No side effects.
 */
export async function assertMaySetPasswordOf(manager: AuthUser, staffId: number | null, role: Role): Promise<void> {
    if (!manager.clinic || manager.clinic.role === 'owner' || staffId === manager.clinic.staffId) return;
    const theirs = await staffPermissions(manager.clinic.clinicId, staffId ?? 0, role);
    if ([...theirs].some((p) => !manager.can(p))) throw ValidationError.of('password', 'رمز همکاری را که دسترسی بیشتری از شما دارد فقط مدیر مطب تعیین می‌کند.');
}

function managedClinic(manager: AuthUser): number {
    if (!manager.clinic || !manager.can('staff.manage')) throw new HttpError(403);
    return manager.clinic.clinicId;
}

function validPermissions(list: unknown[]): Permission[] {
    if (!Array.isArray(list) || !list.every(isPermission)) throw ValidationError.of('permissions', 'دسترسی ناشناخته است.');
    return list;
}

/**
 * A manager hands out or takes away only permissions they hold themselves; otherwise anyone with
 * staff.manage could raise themselves through a colleague's account.
 */
function assertCanHand(manager: AuthUser, given: Set<Permission>, taken: Set<Permission>): void {
    const missing = [...given, ...taken].find((p) => !manager.can(p));
    if (missing) throw ValidationError.of('permissions', 'دسترسی‌ای را که خودتان ندارید نمی‌توانید به دیگری بدهید یا از او بگیرید.');
}

function difference(a: Set<Permission>, b: Set<Permission>): Set<Permission> {
    return new Set([...a].filter((p) => !b.has(p)));
}
