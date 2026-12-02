/**
 * «دستیارهای پزشک» (decisions/0340, owner's go 2026-11-14): which assistant works with which doctor, set by whoever
 * manages the staff. An assignment opens the doctor's «دانشنامه» to the assistant and asks them to confirm its essentials.
 *
 * Rules: one open assignment per doctor and assistant; an assistant may work with several doctors; a doctor is never
 * their own assistant; the assignment is made even when the assistant has not read the essentials yet (owner's go
 * 2026-11-14: soft, the progress is shown), and the answer says how many are left; an ended assignment is kept as the
 * record, never deleted.
 * Never: assign another clinic's staff, or someone who is not an active member of this clinic.
 */
import { db, transaction } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';
import { bookDoctor, bookDoctors } from './books.js';
import { progressOf, syncReadingTasks, type Progress } from './reading.js';

/** An open assignment and where the assistant stands with the doctor's essentials. */
export interface Assignment {
    id: number;
    doctor: { id: number; name: string };
    assistant: { id: number; name: string };
    started_at: Date;
    progress: Progress;
}

/** People who can be assigned to doctors: active members who are not doctors (assistants first), never Ortho's support. */
export async function assistantChoices(clinicId: number): Promise<Array<{ id: number; name: string; role: string }>> {
    const doctors = new Set((await bookDoctors(clinicId)).map((d) => d.id));
    const rows = await db()
        .selectFrom('staff as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['s.id', 'u.name', 's.role'])
        .where('s.clinic_id', '=', clinicId)
        .where('s.is_active', '=', 1)
        .where('s.role', '!=', 'support')
        .orderBy('u.name')
        .execute();
    return rows.filter((r) => !doctors.has(r.id)).sort((a, b) => Number(b.role === 'assistant') - Number(a.role === 'assistant'));
}

/** The clinic's open assignments, of one doctor when given, with each assistant's progress. No side effects. */
export async function openAssignments(clinicId: number, doctorId: number | null = null): Promise<Assignment[]> {
    let q = db()
        .selectFrom('assistant_assignments as a')
        .innerJoin('staff as ds', 'ds.id', 'a.doctor_id')
        .innerJoin('users as du', 'du.id', 'ds.user_id')
        .innerJoin('staff as s', 's.id', 'a.assistant_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select(['a.id', 'a.doctor_id', 'du.name as doctor_name', 'a.assistant_id', 'u.name as assistant_name', 'a.started_at'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.ended_at', 'is', null)
        .where('s.is_active', '=', 1);
    if (doctorId !== null) q = q.where('a.doctor_id', '=', doctorId);
    const rows = await q.orderBy('du.name').orderBy('u.name').execute();
    const result: Assignment[] = [];
    for (const doctor of new Set(rows.map((r) => r.doctor_id))) {
        const mine = rows.filter((r) => r.doctor_id === doctor);
        const progress = await progressOf({ clinicId, doctorId: doctor }, mine.map((r) => r.assistant_id));
        for (const r of mine) result.push({ id: r.id, doctor: { id: r.doctor_id, name: r.doctor_name }, assistant: { id: r.assistant_id, name: r.assistant_name }, started_at: r.started_at, progress: progress.get(r.assistant_id)! });
    }
    return result;
}

/**
 * Assign an assistant to a doctor. Input: the doctor's and the assistant's staff ids. Result: how many of the doctor's
 * essentials the assistant still has to confirm. Errors: 404 not a doctor of this clinic; 422 the assistant is not an
 * active member, is the doctor, or already works with them. Side effects: audit `knowledge.assistant.assigned`; a
 * reading task for the assistant when something is left.
 */
export async function assignAssistant(user: AuthUser, doctorId: number, assistantId: unknown): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    await bookDoctor(clinicId, doctorId);
    const id = Number(assistantId);
    const choice = (await assistantChoices(clinicId)).find((c) => c.id === id);
    if (!choice) throw ValidationError.of('assistant_id', 'دستیار را از کارکنان فعال مطب انتخاب کنید.');
    const book = { clinicId, doctorId };
    return transaction(async (tx) => {
        const open = await tx.selectFrom('assistant_assignments').select('id').where('clinic_id', '=', clinicId).where('doctor_id', '=', doctorId).where('assistant_id', '=', id).where('ended_at', 'is', null).forUpdate().executeTakeFirst();
        if (open) throw ValidationError.of('assistant_id', 'این دستیار از پیش با این پزشک کار می‌کند.');
        const r = await tx.insertInto('assistant_assignments').values({ clinic_id: clinicId, doctor_id: doctorId, assistant_id: id, assigned_by: user.id }).executeTakeFirstOrThrow();
        await syncReadingTasks(book, tx);
        const p = (await progressOf(book, [id], tx)).get(id)!;
        await audit('knowledge.assistant.assigned', { type: 'assistant_assignment', id: Number(r.insertId) }, { doctor: doctorId, assistant: id, left: p.essentials - p.read }, tx);
        return p.essentials - p.read;
    });
}

/**
 * End an assignment: the assistant no longer reads the doctor's book. Errors: 404 another clinic's or an ended
 * assignment. Side effects: audit `knowledge.assistant.ended`; the assistant's reading task for that book closes.
 */
export async function endAssignment(user: AuthUser, assignmentId: number): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const a = await db().selectFrom('assistant_assignments').select(['id', 'doctor_id', 'assistant_id']).where('id', '=', assignmentId).where('clinic_id', '=', clinicId).where('ended_at', 'is', null).executeTakeFirst();
    if (!a) throw new HttpError(404);
    await transaction(async (tx) => {
        await tx.updateTable('assistant_assignments').set({ ended_at: new Date(), ended_by: user.id }).where('id', '=', a.id).execute();
        await syncReadingTasks({ clinicId, doctorId: a.doctor_id }, tx);
        await audit('knowledge.assistant.ended', { type: 'assistant_assignment', id: a.id }, { doctor: a.doctor_id, assistant: a.assistant_id }, tx);
    });
}
