/**
 * Leave on the task list («مرخصی», decisions/0324, owner's go 2026-11-13: «گاهی user … با مرخصی می‌ره»; «در مرخصی،
 * کارهای تازه خودکار به جانشین برسد؟ بله»): from one day to another a staff member's work goes to a stand-in they or
 * the manager named, or, with none, back to everyone of their role; after the last day what is still untouched comes back.
 *
 * Rules:
 * - set and ended by whoever has `tasks.oversee` (the manager by default, decisions/0154);
 * - on its first day the worker moves the person's open tasks to the stand-in; a task made for them during the leave
 *   goes to the stand-in at once (`coverOf`, used by tasks.ts `createTask` and the leads' follow-up); each such task
 *   remembers whose it is (`tasks.covering_for`);
 * - after the last day (or when the manager ends it early) the tasks still `covering_for` the person go back to them;
 *   one somebody took on by their own act (claim, referral, the manager's move) clears `covering_for` and stays;
 * - a stand-in who is away too, or no longer active, is passed over: the work goes to the role;
 * - every step is audited (`absence.added`, `absence.started`, `absence.ended`) with ids and counts only.
 * Never: touch a closed task, another clinic's task, or the person's own sign-in (leave is not deactivation).
 */
import { db, type Conn } from '../../db/index.js';
import { HttpError, ValidationError } from '../../lib/errors.js';
import { addDays, isIsoDate, localDate, type IsoDate } from '../../lib/time.js';
import { parse, z } from '../../lib/validate.js';
import { audit } from '../audit/audit.js';
import type { AuthUser } from '../identity/users.js';

/** Who a task meant for `staffId` goes to today: the person, else their stand-in (or nobody, i.e. their role). */
export interface Cover {
    staffId: number | null;
    /** The absent person the task still belongs to; null when nobody is covering. */
    coveringFor: number | null;
    /** The absent person's role, for a task that goes back to the role. */
    role: string | null;
}

/** The leave a staff member is on today, if any. */
async function absenceToday(conn: Conn, clinicId: number, staffId: number, today: IsoDate) {
    return conn
        .selectFrom('staff_absences')
        .select(['id', 'stand_in_staff_id'])
        .where('clinic_id', '=', clinicId)
        .where('staff_id', '=', staffId)
        .where('from_day', '<=', today)
        .where('to_day', '>=', today)
        .where('ended_at', 'is', null)
        .orderBy('id', 'desc')
        .executeTakeFirst();
}

/** The stand-in when they can take the work: active in the clinic and not away themselves. */
async function usableStandIn(conn: Conn, clinicId: number, standIn: number | null, today: IsoDate): Promise<number | null> {
    if (!standIn) return null;
    const active = await conn.selectFrom('staff').select('id').where('id', '=', standIn).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
    if (!active) return null;
    return (await absenceToday(conn, clinicId, standIn, today)) ? null : standIn;
}

/**
 * Where work meant for `staffId` goes today: to them, or, while they are on leave, to their stand-in (or to their
 * role when there is none). Reads only.
 */
export async function coverOf(conn: Conn, clinicId: number, staffId: number, today: IsoDate = localDate()): Promise<Cover> {
    const away = await absenceToday(conn, clinicId, staffId, today);
    if (!away) return { staffId, coveringFor: null, role: null };
    const person = await conn.selectFrom('staff').select('role').where('id', '=', staffId).executeTakeFirst();
    return { staffId: await usableStandIn(conn, clinicId, away.stand_in_staff_id, today), coveringFor: staffId, role: person?.role ?? null };
}

const absenceSchema = z.object({
    from_day: z.string().refine(isIsoDate, 'روز شروع را انتخاب کنید.'),
    to_day: z.string().refine(isIsoDate, 'روز پایان را انتخاب کنید.'),
    stand_in_staff_id: z.coerce.number().int().positive().nullish().transform((v) => v ?? null),
    note: z.string().trim().max(200).nullish().transform((v) => v || null),
});

/**
 * Put a staff member on leave (`from_day`, `to_day`, optional `stand_in_staff_id` and `note`). A leave that starts today
 * moves their work at once. Errors: 404 for another clinic's staff member; 422 on `to_day` (before the start, or over),
 * `stand_in_staff_id` (themselves, or not an active colleague) or `from_day` (overlaps a leave they already have).
 * Side effects: the leave, audit `absence.added`, and what `startAbsences` does on its first day.
 */
export async function addAbsence(user: AuthUser, staffId: number, input: unknown, today: IsoDate = localDate()): Promise<number> {
    const clinicId = user.clinic!.clinicId;
    const person = await db().selectFrom('staff').select('id').where('id', '=', staffId).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!person) throw new HttpError(404);
    const v = parse(absenceSchema, input);
    if (v.to_day < v.from_day || v.to_day < today) throw ValidationError.of('to_day', 'روز پایان باید بعد از روز شروع و از امروز به بعد باشد.');
    if (v.stand_in_staff_id) {
        if (v.stand_in_staff_id === staffId) throw ValidationError.of('stand_in_staff_id', 'جانشین باید همکار دیگری باشد.');
        const ok = await db().selectFrom('staff').select('id').where('id', '=', v.stand_in_staff_id).where('clinic_id', '=', clinicId).where('is_active', '=', 1).executeTakeFirst();
        if (!ok) throw ValidationError.of('stand_in_staff_id', 'این همکار در مطب فعال نیست.');
    }
    const overlap = await db().selectFrom('staff_absences').select('id').where('clinic_id', '=', clinicId).where('staff_id', '=', staffId).where('ended_at', 'is', null).where('from_day', '<=', v.to_day).where('to_day', '>=', v.from_day).executeTakeFirst();
    if (overlap) throw ValidationError.of('from_day', 'این همکار در این روزها مرخصی دیگری دارد.');
    const r = await db().insertInto('staff_absences').values({ clinic_id: clinicId, staff_id: staffId, from_day: v.from_day, to_day: v.to_day, stand_in_staff_id: v.stand_in_staff_id, note: v.note, created_by: user.id }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await audit('absence.added', { type: 'staff', id: staffId }, { absence: id, stand_in: v.stand_in_staff_id });
    await startAbsences(clinicId, today);
    return id;
}

/**
 * End a leave now: one that has not started is dropped, one under way ends today and its work comes back at once.
 * Errors: 404 for another clinic's leave. Side effects: the leave, the tasks, audit `absence.ended`.
 */
export async function endAbsence(user: AuthUser, id: number, today: IsoDate = localDate()): Promise<void> {
    const clinicId = user.clinic!.clinicId;
    const a = await db().selectFrom('staff_absences').select(['id', 'staff_id', 'started_at', 'ended_at']).where('id', '=', id).where('clinic_id', '=', clinicId).executeTakeFirst();
    if (!a) throw new HttpError(404);
    if (a.ended_at) return;
    await db().updateTable('staff_absences').set({ to_day: addDays(today, -1) }).where('id', '=', id).execute();
    await endAbsences(clinicId, today);
}

/** The clinic's leaves that are under way or still to come, soonest first, with names. Reads only. */
export async function currentAbsences(clinicId: number, today: IsoDate = localDate()) {
    return db()
        .selectFrom('staff_absences as a')
        .innerJoin('staff as s', 's.id', 'a.staff_id')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .leftJoin('staff as si', 'si.id', 'a.stand_in_staff_id')
        .leftJoin('users as su', 'su.id', 'si.user_id')
        .select(['a.id', 'a.staff_id', 'a.from_day', 'a.to_day', 'a.note', 'u.name', 'su.name as stand_in'])
        .where('a.clinic_id', '=', clinicId)
        .where('a.ended_at', 'is', null)
        .where('a.to_day', '>=', today)
        .orderBy('a.from_day')
        .execute();
}

/**
 * Start the leaves whose first day has come: the person's open tasks go to the stand-in (or their role), each marked
 * as still theirs. `clinicId` narrows to one clinic (the add form); the worker runs all. Returns how many tasks moved.
 */
export async function startAbsences(clinicId: number | null = null, today: IsoDate = localDate()): Promise<number> {
    let q = db().selectFrom('staff_absences as a').innerJoin('staff as s', 's.id', 'a.staff_id').select(['a.id', 'a.clinic_id', 'a.staff_id', 'a.stand_in_staff_id', 's.role']).where('a.started_at', 'is', null).where('a.ended_at', 'is', null).where('a.from_day', '<=', today).where('a.to_day', '>=', today);
    if (clinicId) q = q.where('a.clinic_id', '=', clinicId);
    let moved = 0;
    for (const a of await q.execute()) {
        await db().transaction().execute(async (tx) => {
            const standIn = await usableStandIn(tx, a.clinic_id, a.stand_in_staff_id, today);
            const r = await tx
                .updateTable('tasks')
                .set((eb) => ({ assignee_staff_id: standIn, assignee_role: eb.fn.coalesce('assignee_role', eb.val(a.role)), covering_for: a.staff_id, late_at: null }))
                .where('clinic_id', '=', a.clinic_id)
                .where('status', '=', 'open')
                .where('assignee_staff_id', '=', a.staff_id)
                .executeTakeFirst();
            const n = Number(r.numUpdatedRows ?? 0);
            moved += n;
            await tx.updateTable('staff_absences').set({ started_at: new Date() }).where('id', '=', a.id).execute();
            await audit('absence.started', { type: 'staff', id: a.staff_id }, { absence: a.id, tasks: n, stand_in: standIn }, tx);
        });
    }
    return moved;
}

/**
 * End the leaves whose last day has passed: the tasks still marked as the person's go back to them (if they are still
 * active; else they stay where they are, for the manager to move). Returns how many tasks came back.
 */
export async function endAbsences(clinicId: number | null = null, today: IsoDate = localDate()): Promise<number> {
    let q = db().selectFrom('staff_absences as a').innerJoin('staff as s', 's.id', 'a.staff_id').select(['a.id', 'a.clinic_id', 'a.staff_id', 's.is_active']).where('a.ended_at', 'is', null).where('a.to_day', '<', today);
    if (clinicId) q = q.where('a.clinic_id', '=', clinicId);
    let back = 0;
    for (const a of await q.execute()) {
        await db().transaction().execute(async (tx) => {
            let n = 0;
            if (a.is_active) {
                const r = await tx.updateTable('tasks').set({ assignee_staff_id: a.staff_id, covering_for: null, late_at: null }).where('clinic_id', '=', a.clinic_id).where('status', '=', 'open').where('covering_for', '=', a.staff_id).executeTakeFirst();
                n = Number(r.numUpdatedRows ?? 0);
            }
            back += n;
            await tx.updateTable('staff_absences').set({ ended_at: new Date() }).where('id', '=', a.id).execute();
            await audit('absence.ended', { type: 'staff', id: a.staff_id }, { absence: a.id, tasks: n }, tx);
        });
    }
    return back;
}

/** The worker's step: start the leaves that begin today, end those that are over. Returns how many tasks moved. */
export async function runAbsences(today: IsoDate = localDate()): Promise<number> {
    return (await endAbsences(null, today)) + (await startAbsences(null, today));
}
