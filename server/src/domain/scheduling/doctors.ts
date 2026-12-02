import { db, type Conn } from '../../db/index.js';
import { stagePerson } from '../treatments/team.js';

/**
 * Booking by doctor (decisions/0194): which doctors can take a visit type, and which doctor a
 * treatment's visit should go to by default.
 *
 * Rules it guarantees:
 * - a doctor is an active staff row with «درمانگر است و نوبت می‌گیرد» and at least one weekly hour;
 * - a doctor with no `clinician_types` row takes every type, so clinics that never chose keep
 *   booking as before; with rows, only the listed types;
 * - the default doctor of a stage's visit is the care-team role's person for that stage (decisions/0202),
 *   else its treatment's doctor; reception may still pick any
 *   other doctor without a reason (owner's decision 2026-11-01).
 *
 * It never books or blocks anything itself: the slot engine and `bookAppointment` decide.
 */

/** A doctor as the booking sheet shows them. */
export interface BookableDoctor {
    id: number;
    name: string;
    title: string | null;
    color: string | null;
}

/**
 * The staff ids that may take a type, out of the given clinicians.
 * Input: the clinic, the type and the candidate staff ids. Result: the subset that takes the type.
 */
export async function takingType(clinicId: number, typeId: number, staffIds: number[], conn: Conn = db()): Promise<Set<number>> {
    if (!staffIds.length) return new Set();
    const rows = await conn.selectFrom('clinician_types').select(['staff_id', 'appointment_type_id']).where('clinic_id', '=', clinicId).where('staff_id', 'in', staffIds).execute();
    const chosen = new Map<number, Set<number>>();
    for (const r of rows) chosen.set(r.staff_id, (chosen.get(r.staff_id) ?? new Set()).add(r.appointment_type_id));
    return new Set(staffIds.filter((id) => !chosen.has(id) || chosen.get(id)!.has(typeId)));
}

/**
 * The doctors reception can book a type with, by name.
 * Input: the clinic and the type. Result: doctors with weekly hours who take the type.
 */
export async function doctorsForType(clinicId: number, typeId: number): Promise<BookableDoctor[]> {
    const rows = await db()
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['s.id', 'u.name', 's.title', 's.color'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_clinician', '=', 1)
        .where('s.is_active', '=', 1)
        .where((eb) => eb.exists(eb.selectFrom('working_hours as h').select('h.id').whereRef('h.owner_id', '=', 's.id').where('h.owner_type', '=', 'staff').where('h.clinic_id', '=', clinicId)))
        .orderBy('u.name')
        .execute();
    const taking = await takingType(clinicId, typeId, rows.map((r) => r.id));
    return rows.filter((r) => taking.has(r.id));
}

/**
 * The doctor a stage's visit goes to by default: the person of the care-team role that does the stage
 * (decisions/0202), else its treatment's doctor.
 * Input: the clinic and the stage instance. Result: the staff id, or null when the treatment has none.
 */
export async function stageDoctor(clinicId: number, stageInstanceId: number): Promise<number | null> {
    const row = await db()
        .selectFrom('stage_instances as s')
        .innerJoin('process_instances as i', 'i.id', 's.instance_id')
        .innerJoin('patient_treatments as t', 't.id', 'i.treatment_id')
        .select(['t.id as treatment_id', 't.clinician_id', 's.stage_key'])
        .where('s.id', '=', stageInstanceId)
        .where('s.clinic_id', '=', clinicId)
        .executeTakeFirst();
    if (!row) return null;
    return (await stagePerson(clinicId, row.treatment_id, row.stage_key)) ?? row.clinician_id;
}
