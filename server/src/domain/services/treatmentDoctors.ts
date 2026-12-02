/**
 * «پزشکان مجاز» of a treatment or a category (decisions/0210, owner's ask 2026-11-02: allowed doctors on
 * the treatment's own page). Who may do a treatment is who takes its own appointment types; that is the
 * same `clinician_types` list «پزشکان» edits, so booking reads one rule and the two pages never disagree.
 *
 * Rules it guarantees:
 * - a doctor with no list takes every type (decisions/0194): they show as «همه» and need no change to be
 *   allowed. Taking a treatment away from such a doctor turns their «all» into an explicit list of every
 *   other active type, so nothing else changes for them;
 * - only a treatment's own types (decisions/0209) are touched, never general ones other treatments share;
 * - a doctor is never left with an empty list by a removal, because empty means «all». Removing their
 *   last type is refused, and the message points to «پزشکان»;
 * - a category's change is its treatments' changes, all in one transaction.
 * Every change is audited `doctor.updated` with the treatment or category it came from.
 * Never: touch another clinic's doctors or types, or change a role.
 */
import { db, transaction, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { categoryTree } from './categories.js';

/** How a doctor stands with a set of types: takes every type, all of these, some, or none. */
export type Allowed = 'all' | 'yes' | 'partial' | 'no';

/** One doctor and how they stand with a treatment or category. */
export interface DoctorAllowed { id: number; name: string; color: string | null; allowed: Allowed }

/** Active doctors and each one's list of type ids (missing = every type). */
async function doctorLists(conn: Conn, clinicId: number) {
    const [doctors, rows] = await Promise.all([
        conn.selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name', 's.color']).where('s.clinic_id', '=', clinicId).where('s.is_clinician', '=', 1).where('s.is_active', '=', 1).orderBy('u.name').execute(),
        conn.selectFrom('clinician_types').select(['staff_id', 'appointment_type_id']).where('clinic_id', '=', clinicId).execute(),
    ]);
    const lists = new Map<number, Set<number>>();
    for (const r of rows) lists.set(r.staff_id, (lists.get(r.staff_id) ?? new Set()).add(r.appointment_type_id));
    return { doctors, lists };
}

/** The clinic's active doctors, by name, for the tree page's category editor. No side effects. */
export async function activeDoctors(clinicId: number): Promise<Array<{ id: number; name: string; color: string | null }>> {
    return (await doctorLists(db(), clinicId)).doctors;
}

/** How one list stands with a set of type ids. */
function standing(list: Set<number> | undefined, typeIds: number[]): Allowed {
    if (!list) return 'all';
    const taken = typeIds.filter((t) => list.has(t)).length;
    return taken === 0 ? 'no' : taken === typeIds.length ? 'yes' : 'partial';
}

/** The own type ids of the given treatments. */
async function ownTypes(conn: Conn, clinicId: number, serviceIds: number[]): Promise<number[]> {
    if (!serviceIds.length) return [];
    return (await conn.selectFrom('appointment_types').select('id').where('clinic_id', '=', clinicId).where('service_id', 'in', serviceIds).execute()).map((t) => t.id);
}

/** The treatments in a category and everything beneath it. 404 for another clinic's category. */
async function servicesUnder(conn: Conn, clinicId: number, categoryId: number): Promise<number[]> {
    const tree = await categoryTree(clinicId, conn);
    if (!tree.some((c) => c.id === categoryId)) throw new HttpError(404);
    const ids = new Set([categoryId]);
    for (const c of tree) if (c.parent_id !== null && ids.has(c.parent_id)) ids.add(c.id);
    return (await conn.selectFrom('services').select('id').where('clinic_id', '=', clinicId).where('category_id', 'in', [...ids]).execute()).map((s) => s.id);
}

/**
 * Every active doctor and how they stand with a treatment's own types; an empty `type_ids` means the
 * treatment has no own type yet. No side effects.
 */
export async function treatmentDoctors(clinicId: number, serviceId: number): Promise<{ type_ids: number[]; doctors: DoctorAllowed[] }> {
    const typeIds = await ownTypes(db(), clinicId, [serviceId]);
    const { doctors, lists } = await doctorLists(db(), clinicId);
    return { type_ids: typeIds, doctors: doctors.map((d) => ({ ...d, allowed: typeIds.length ? standing(lists.get(d.id), typeIds) : lists.has(d.id) ? 'no' : 'all' })) };
}

/** How every active doctor stands with each category's treatments, by category id then staff id. No side effects. */
export async function categoryDoctors(clinicId: number): Promise<Record<number, Record<number, Allowed>>> {
    const [tree, services, types, { doctors, lists }] = await Promise.all([
        categoryTree(clinicId),
        db().selectFrom('services').select(['id', 'category_id']).where('clinic_id', '=', clinicId).execute(),
        db().selectFrom('appointment_types').select(['id', 'service_id']).where('clinic_id', '=', clinicId).where('service_id', 'is not', null).execute(),
        doctorLists(db(), clinicId),
    ]);
    const out: Record<number, Record<number, Allowed>> = {};
    for (const c of tree) {
        const cats = new Set([c.id]);
        for (const k of tree) if (k.parent_id !== null && cats.has(k.parent_id)) cats.add(k.id);
        const svc = new Set(services.filter((s) => s.category_id !== null && cats.has(s.category_id)).map((s) => s.id));
        const typeIds = types.filter((t) => svc.has(t.service_id!)).map((t) => t.id);
        out[c.id] = Object.fromEntries(doctors.map((d) => [d.id, typeIds.length ? standing(lists.get(d.id), typeIds) : 'all']));
    }
    return out;
}

const allowSchema = z.object({ allowed: z.boolean() });

/**
 * Allow a doctor to do a treatment, or take it away. Throws 404 for another clinic's treatment or doctor,
 * 422 when the treatment has no own type yet, or when removing would leave the doctor with no type.
 * Side effect: `clinician_types` rows, audit `doctor.updated` (`from: service`).
 */
export async function setTreatmentDoctor(user: AuthUser, serviceId: number, staffId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const s = await tx.selectFrom('services').select('id').where('id', '=', serviceId).where('clinic_id', '=', clinicId).executeTakeFirst();
        if (!s) throw new HttpError(404);
        // Ownership before validation: another clinic's id must answer 404, never a 422 that confirms it exists.
        const { allowed } = parse(allowSchema, input);
        await setForTypes(tx, clinicId, staffId, await ownTypes(tx, clinicId, [serviceId]), allowed);
        await audit('doctor.updated', { type: 'staff', id: staffId }, { from: 'service', service: serviceId, allowed }, tx);
    });
}

const bulkSchema = z.object({
    service_ids: z.array(z.coerce.number().int().positive()).min(1, 'دست‌کم یک درمان را انتخاب کنید.').max(200),
    staff_id: z.coerce.number().int().positive(),
    allowed: z.boolean(),
});

/** What a bulk change did: the treatments changed and those left as they were because they own no visit type yet. */
export interface BulkDoctorResult { applied: number[]; skipped: Array<{ id: number; name: string }> }

/**
 * «پزشکان مجاز برای انتخاب‌شده‌ها» (decisions/0241): the same change as `setTreatmentDoctor` for many
 * treatments in one transaction, one audit `doctor.updated` (`from: service`, `bulk: true`) per treatment.
 * A treatment without an own type cannot be given or taken (its rule is its general types), so it is
 * skipped and named, instead of failing the whole batch with the single form's 422. Throws 404 for a
 * treatment or doctor of another clinic, 422 on `service_ids` when empty or on `allowed` when a removal
 * would leave the doctor with no type at all.
 */
export async function setTreatmentDoctorsBulk(user: AuthUser, input: unknown): Promise<BulkDoctorResult> {
    const clinicId = user.clinic!.clinicId;
    const v = parse(bulkSchema, input);
    const ids = [...new Set(v.service_ids)];
    return transaction(async (tx) => {
        const services = await tx.selectFrom('services').select(['id', 'name']).where('clinic_id', '=', clinicId).where('id', 'in', ids).execute();
        if (services.length !== ids.length) throw new HttpError(404);
        const result: BulkDoctorResult = { applied: [], skipped: [] };
        for (const s of services) {
            const types = await ownTypes(tx, clinicId, [s.id]);
            if (!types.length) {
                result.skipped.push(s);
                continue;
            }
            await setForTypes(tx, clinicId, v.staff_id, types, v.allowed);
            await audit('doctor.updated', { type: 'staff', id: v.staff_id }, { from: 'service', service: s.id, allowed: v.allowed, bulk: true }, tx);
            result.applied.push(s.id);
        }
        return result;
    });
}

/**
 * The same for every treatment in a category and beneath it. Throws 404 for another clinic's category or
 * doctor, 422 as `setTreatmentDoctor`. Side effect: `clinician_types` rows, audit `doctor.updated` (`from: category`).
 */
export async function setCategoryDoctor(user: AuthUser, categoryId: number, staffId: number, input: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        const services = await servicesUnder(tx, clinicId, categoryId);
        const { allowed } = parse(allowSchema, input);
        await setForTypes(tx, clinicId, staffId, await ownTypes(tx, clinicId, services), allowed);
        await audit('doctor.updated', { type: 'staff', id: staffId }, { from: 'category', category: categoryId, allowed }, tx);
    });
}

/** Add or take away a set of types in one doctor's list, keeping «all» and never leaving it empty. */
async function setForTypes(tx: Conn, clinicId: number, staffId: number, typeIds: number[], allowed: boolean): Promise<void> {
    const doctor = await tx.selectFrom('staff').select('id').where('id', '=', staffId).where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).executeTakeFirst();
    if (!doctor) throw new HttpError(404);
    if (!typeIds.length) throw ValidationError.of('allowed', 'این درمان هنوز نوبت خودش را ندارد؛ اول در «نوبت‌ها و مسیر درمان» نوبتش را بسازید.');
    const current = (await tx.selectFrom('clinician_types').select('appointment_type_id').where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).execute()).map((r) => r.appointment_type_id);
    const takesAll = current.length === 0;
    if (allowed && takesAll) return;
    const base = takesAll ? (await tx.selectFrom('appointment_types').select('id').where('clinic_id', '=', clinicId).where('is_active', '=', 1).execute()).map((t) => t.id) : current;
    const next = allowed ? [...new Set([...base, ...typeIds])] : base.filter((t) => !typeIds.includes(t));
    if (!next.length) throw ValidationError.of('allowed', 'این پزشک نوبت دیگری نمی‌گیرد؛ اگر دیگر درمان نمی‌کند، از «پزشکان» یا «همکاران مطب» تغییرش دهید.');
    await tx.deleteFrom('clinician_types').where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).execute();
    await tx.insertInto('clinician_types').values(next.map((t) => ({ clinic_id: clinicId, staff_id: staffId, appointment_type_id: t }))).execute();
}
