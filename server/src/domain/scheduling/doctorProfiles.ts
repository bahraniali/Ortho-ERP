import { db, transaction } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

/**
 * «پزشکان» (decisions/0195): one place for what booking needs to know about each doctor — specialty,
 * title, calendar colour and the visit types they take. Hours and leave stay in working_hours and
 * schedule_blocks and are edited on the same page through the existing routes.
 *
 * Rules it guarantees:
 * - a doctor is a staff row with «درمانگر است و نوبت می‌گیرد»; anyone can be one (owner's decision
 *   2026-11-01: a doctor is a profile on any user, not a separate kind of account);
 * - the visit types are replaced as a whole; an empty list means every type (decisions/0194);
 * - every change is audited `doctor.updated`.
 *
 * It never changes the person's role or permissions: those stay on «همکاران مطب».
 */

/** Specialties a clinic can give a doctor, with their Persian names. */
export const SPECIALTIES = {
    ortho: 'ارتودنسی',
    general: 'دندانپزشک عمومی',
    endo: 'اندودانتیکس (عصب‌کشی)',
    restorative: 'ترمیمی و زیبایی',
    prostho: 'پروتز',
    perio: 'پریودانتیکس (لثه)',
    surgery: 'جراحی فک و دهان',
    pedo: 'کودکان',
    implant: 'ایمپلنت',
    radiology: 'رادیولوژی',
    other: 'سایر',
} as const;
export type Specialty = keyof typeof SPECIALTIES;

/** A doctor as «پزشکان» shows and edits them. */
export interface DoctorProfile {
    id: number;
    name: string;
    title: string | null;
    specialty: Specialty | null;
    color: string | null;
    type_ids: number[];
}

/** Every active doctor of the clinic with their profile, by name. */
export async function listDoctorProfiles(clinicId: number): Promise<DoctorProfile[]> {
    const [rows, types] = await Promise.all([
        db()
            .selectFrom('staff as s')
            .innerJoin('users as u', 'u.id', 's.user_id')
            .select(['s.id', 'u.name', 's.title', 's.specialty', 's.color'])
            .where('s.clinic_id', '=', clinicId)
            .where('s.is_clinician', '=', 1)
            .where('s.is_active', '=', 1)
            .orderBy('u.name')
            .execute(),
        db().selectFrom('clinician_types').select(['staff_id', 'appointment_type_id']).where('clinic_id', '=', clinicId).execute(),
    ]);
    return rows.map((r) => ({ ...r, specialty: (r.specialty as Specialty | null) ?? null, type_ids: types.filter((t) => t.staff_id === r.id).map((t) => t.appointment_type_id) }));
}

const profileSchema = z.object({
    title: z.string().trim().max(120).nullable().optional(),
    specialty: z.enum(Object.keys(SPECIALTIES) as [Specialty, ...Specialty[]]).nullable().optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'رنگ معتبر نیست.').nullable().optional(),
    type_ids: z.array(z.coerce.number().int().positive()).max(100).default([]),
});

/**
 * Save one doctor's profile. Input: title, specialty, colour and the visit type ids they take
 * (empty = all). Errors: 404 when the person is not an active doctor of this clinic; a validation
 * error on `type_ids` for a type of another clinic. Side effect: audit `doctor.updated`.
 */
export async function saveDoctorProfile(user: AuthUser, staffId: number, input: unknown): Promise<void> {
    const p = parse(profileSchema, input);
    const clinicId = user.clinic!.clinicId;
    const doctor = await db().selectFrom('staff').select('id').where('id', '=', staffId).where('clinic_id', '=', clinicId).where('is_clinician', '=', 1).executeTakeFirst();
    if (!doctor) throw new HttpError(404);
    const typeIds = [...new Set(p.type_ids)];
    if (typeIds.length) {
        const own = await db().selectFrom('appointment_types').select('id').where('clinic_id', '=', clinicId).where('id', 'in', typeIds).execute();
        if (own.length !== typeIds.length) throw ValidationError.of('type_ids', 'نوع نوبت پیدا نشد.');
    }
    await transaction(async (tx) => {
        await tx.updateTable('staff').set({ title: p.title || null, specialty: p.specialty ?? null, color: p.color ?? null }).where('id', '=', staffId).execute();
        await tx.deleteFrom('clinician_types').where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).execute();
        if (typeIds.length) await tx.insertInto('clinician_types').values(typeIds.map((t) => ({ clinic_id: clinicId, staff_id: staffId, appointment_type_id: t }))).execute();
        await audit('doctor.updated', { type: 'staff', id: staffId }, { specialty: p.specialty ?? null, types: typeIds.length }, tx);
    });
}
