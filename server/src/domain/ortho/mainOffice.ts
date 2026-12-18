/**
 * A doctor's «مطب اصلی» (owner's decision D4 2026-12-18, decisions/0393): the one clinic here that receives the
 * enquiries patients send to the doctor's own office on Ortho.ir (an enquiry with no clinic chosen). An enquiry for a
 * clinic goes to that clinic only; this choice settles the rest, so one enquiry never lands in two clinics.
 *
 * Rules it guarantees: the main office is always one of the person's active clinics where they are active staff; with
 * no choice (or a choice no longer valid) it is their first such clinic by creation, and the answer says it is the
 * default. Never: let a person name a clinic they do not work in.
 */
import { db } from '../../db/index.js';
import { HttpError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';

/** One clinic a person could name as main office. */
export interface OfficeChoice {
    clinicId: number;
    name: string;
}

/** The main office and whether the person chose it (false: the first clinic by creation, the default). */
export interface MainOffice extends OfficeChoice {
    chosen: boolean;
}

/** The person's active clinics where they are active staff, first made first. */
export async function officeChoices(userId: number): Promise<OfficeChoice[]> {
    const rows = await db()
        .selectFrom('staff as s')
        .innerJoin('clinics as c', 'c.id', 's.clinic_id')
        .select(['c.id', 'c.name'])
        .where('s.user_id', '=', userId)
        .where('s.is_active', '=', 1)
        .where('c.is_active', '=', 1)
        .orderBy('c.created_at')
        .orderBy('c.id')
        .execute();
    return rows.map((r) => ({ clinicId: r.id, name: r.name }));
}

/** The person's main office, or null when they work in no clinic. */
export async function mainOfficeOf(userId: number): Promise<MainOffice | null> {
    const [choices, user] = await Promise.all([
        officeChoices(userId),
        db().selectFrom('users').select('ortho_ir_main_clinic_id').where('id', '=', userId).executeTakeFirst(),
    ]);
    const chosen = choices.find((c) => c.clinicId === user?.ortho_ir_main_clinic_id);
    if (chosen) return { ...chosen, chosen: true };
    return choices[0] ? { ...choices[0], chosen: false } : null;
}

/**
 * Names the person's main office (`clinicId`), or goes back to the default (null). Throws HttpError 403 for a clinic
 * the person does not work in. Side effect: audit `user.ortho_ir_main_office`.
 */
export async function setMainOffice(userId: number, clinicId: number | null): Promise<void> {
    if (clinicId !== null && !(await officeChoices(userId)).some((c) => c.clinicId === clinicId)) throw new HttpError(403);
    await db().updateTable('users').set({ ortho_ir_main_clinic_id: clinicId }).where('id', '=', userId).execute();
    await audit('user.ortho_ir_main_office', { type: 'user', id: userId }, { clinic_id: clinicId });
}
