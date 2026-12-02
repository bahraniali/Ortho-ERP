/**
 * Units (phase 1.2, decisions/0050): seating a visit on one of the clinic's units (a chair, a room,
 * the X-ray), moving it and freeing it. Each seating is a unit_assignments row; moving closes one row
 * and opens the next, so the rows are the day's history of every unit.
 *
 * Guarantees:
 * - a unit holds one visit and a visit sits on one unit at a time (checked under the day lock, and
 *   by unique keys in the database);
 * - only an open visit is seated, only on an active unit of the same clinic;
 * - closing a visit frees its unit (visits.ts calls freeUnit in the same transaction);
 * - a patient taken off their unit loses their place in the doctor's queue (queue.ts).
 * Never: seat on another clinic's unit or move another clinic's visit.
 */
import { db, transaction, type Conn, type Tx } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { localDate } from '../../lib/time.js';
import type { AuthUser } from '../identity/users.js';
import { lockDays } from '../scheduling/transitions.js';
import { dropCall } from './queue.js';

/** A unit as «امروز» shows it: who sits there now, if anyone. */
export interface UnitState {
    id: number;
    name: string;
    kind: string;
    visit: { id: number; patient: { id: number; name: string }; seated_at: string } | null;
}

/**
 * Seat a visit on a unit, or move it there from the unit it sits on.
 * Inputs: the visit id and the unit's resource id. Throws HttpError 404 (not this clinic's visit),
 * ValidationError 'visit' (the visit is closed), 'resource_id' (not an active unit here, or taken).
 * Side effects: none beyond the rows; the assignments are themselves the record.
 */
export async function seatVisit(user: AuthUser, visitId: number, resourceId: unknown): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const unitId = Number(resourceId);
    if (!Number.isInteger(unitId) || unitId <= 0) throw ValidationError.of('resource_id', 'یونیت را انتخاب کنید.');
    const unit = await db().selectFrom('resources').select(['id', 'name']).where('id', '=', unitId).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
    if (!unit) throw ValidationError.of('resource_id', 'این یونیت در مطب نیست.');
    try {
        await transaction(async (tx) => {
            // Every seating of the day takes the same lock, so two desks never seat on one unit at once.
            await lockDays(tx, clinicId, [localDate()]);
            const visit = await openVisit(tx, clinicId, visitId);
            const current = await openAssignment(tx, 'visit_id', visit.id);
            if (current?.resource_id === unit.id) return;
            const taken = await openAssignment(tx, 'resource_id', unit.id);
            if (taken) throw ValidationError.of('resource_id', `«${unit.name}» پر است؛ اول آن را آزاد کنید.`);
            if (current) await release(tx, current.id, user.id);
            await tx.insertInto('unit_assignments').values({ clinic_id: clinicId, visit_id: visit.id, resource_id: unit.id, seated_at: new Date(), seated_by: user.id }).execute();
        });
    } catch (e) {
        // The unique keys back the check above; a duplicate here means another desk won the unit.
        if ((e as { code?: string }).code === 'ER_DUP_ENTRY') throw ValidationError.of('resource_id', `«${unit.name}» همین حالا پر شد.`);
        throw e;
    }
}

/**
 * Free the unit a visit sits on; the visit stays open (back to the waiting room) and an open doctor
 * call is withdrawn.
 * Throws HttpError 404 (not this clinic's visit), ValidationError 'visit' (closed, or on no unit).
 */
export async function unseatVisit(user: AuthUser, visitId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    await transaction(async (tx) => {
        await lockDays(tx, clinicId, [localDate()]);
        const visit = await openVisit(tx, clinicId, visitId);
        const current = await openAssignment(tx, 'visit_id', visit.id);
        if (!current) throw ValidationError.of('visit', 'این بیمار روی یونیتی نیست.');
        await release(tx, current.id, user.id);
        // Off the unit the doctor would not find the patient, so an open call is withdrawn (decisions/0052).
        await dropCall(tx, visit.id, user.id);
    });
}

/** Free a closing visit's unit and withdraw its doctor call, inside the transaction that closes the visit. */
export async function freeUnit(tx: Tx, visitId: number, actor: number | null): Promise<void> {
    const current = await openAssignment(tx, 'visit_id', visitId);
    if (current) await release(tx, current.id, actor);
    await dropCall(tx, visitId, actor);
}

/** The clinic's active units and who sits on each now, in the clinic's own order. No side effects. */
export async function unitStates(clinicId: number, conn: Conn = db()): Promise<UnitState[]> {
    const [units, seated] = await Promise.all([
        conn.selectFrom('resources').select(['id', 'name', 'kind']).where('clinic_id', '=', clinicId).where('is_active', '=', 1).orderBy('sort').orderBy('id').execute(),
        conn
            .selectFrom('unit_assignments as u')
            .innerJoin('visits as v', 'v.id', 'u.visit_id')
            .innerJoin('patients as p', 'p.id', 'v.patient_id')
            .select(['u.resource_id', 'u.seated_at', 'v.id as visit_id', 'p.id as patient_id', 'p.first_name', 'p.last_name'])
            .where('u.clinic_id', '=', clinicId)
            .where('u.released_at', 'is', null)
            .execute(),
    ]);
    const byUnit = new Map(seated.map((s) => [s.resource_id, s]));
    return units.map((u) => {
        const s = byUnit.get(u.id);
        return { ...u, visit: s ? { id: s.visit_id, patient: { id: s.patient_id, name: `${s.first_name} ${s.last_name}`.trim() }, seated_at: s.seated_at.toISOString() } : null };
    });
}

async function openVisit(tx: Tx, clinicId: number, visitId: number) {
    const v = await tx.selectFrom('visits').select(['id', 'status']).where('id', '=', visitId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!v) throw new HttpError(404);
    if (v.status !== 'open') throw ValidationError.of('visit', 'این ویزیت بسته شده است.');
    return v;
}

function openAssignment(tx: Conn, by: 'visit_id' | 'resource_id', id: number) {
    return tx.selectFrom('unit_assignments').select(['id', 'resource_id']).where(by, '=', id).where('released_at', 'is', null).forUpdate().executeTakeFirst();
}

async function release(tx: Tx, assignmentId: number, actor: number | null): Promise<void> {
    await tx.updateTable('unit_assignments').set({ released_at: new Date(), released_by: actor }).where('id', '=', assignmentId).execute();
}
