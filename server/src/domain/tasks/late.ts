/**
 * Late tasks, told in two steps (decisions/0151; owner 2026-11-01: «اول به خود فرد، بعد به مدیر»):
 * 1. when an open task passes its due time, the person it is for (or everyone in its role's pool)
 *    gets «کار دیرشده» once;
 * 2. when it is still open the clinic's set hours later (`task.escalated`'s number, 24 by default),
 *    the managers the clinic chose get «کار دیرشده برای مدیر» once.
 *
 * Rules:
 * - each step happens once per task (`tasks.late_at`, `escalated_at`, plus the notification key);
 * - a task with nobody named (no person, no role) skips step 1: there is no one to tell but the manager;
 * - the clinic's notification settings decide whether a step is sent at all and to which roles.
 * Never: close, move or reassign a task here.
 */
import { db } from '../../db/index.js';
import { jalaliLabel, localDate } from '../../lib/time.js';
import { ROLES, isRole } from '../identity/roles.js';
import { notificationRule, notify } from '../notifications/notify.js';

/** How many late tasks one tick tells about per step. */
const BATCH = 200;

/** What one tick did. */
export interface LateTick {
    late: number;
    escalated: number;
}

/** Worker step: both steps for every clinic. Safe to repeat. */
export async function runLateTasks(now = new Date()): Promise<LateTick> {
    return { late: await tellPeople(now), escalated: await tellManagers(now) };
}

const lateQuery = () =>
    db()
        .selectFrom('tasks')
        .select(['id', 'clinic_id', 'title', 'due_at', 'assignee_role', 'assignee_staff_id'])
        .where('status', '=', 'open')
        .where('due_at', 'is not', null);

async function tellPeople(now: Date): Promise<number> {
    const rows = await lateQuery().where('due_at', '<', now).where('late_at', 'is', null).limit(BATCH).execute();
    for (const t of rows) {
        const staffIds = await assignees(t.clinic_id, t.assignee_role, t.assignee_staff_id);
        if (staffIds.length) await notify({ clinicId: t.clinic_id, event: 'task.late', words: { title: t.title, due: dueLabel(t.due_at!) }, staffIds, url: `/tasks/${t.id}`, key: `task.late:${t.id}` });
        await db().updateTable('tasks').set({ late_at: now }).where('id', '=', t.id).execute();
    }
    return rows.length;
}

async function tellManagers(now: Date): Promise<number> {
    let told = 0;
    const clinics = await db().selectFrom('tasks').select('clinic_id').distinct().where('status', '=', 'open').where('due_at', '<', now).where('escalated_at', 'is', null).execute();
    for (const { clinic_id: clinicId } of clinics) {
        const hours = (await notificationRule(clinicId, 'task.escalated')).param ?? 24;
        const rows = await lateQuery()
            .where('clinic_id', '=', clinicId)
            .where('escalated_at', 'is', null)
            .where('due_at', '<', new Date(now.getTime() - hours * 3600_000))
            .limit(BATCH)
            .execute();
        for (const t of rows) {
            await notify({ clinicId, event: 'task.escalated', words: { title: t.title, due: dueLabel(t.due_at!), who: await whoLabel(clinicId, t.assignee_role, t.assignee_staff_id) }, url: `/tasks/${t.id}`, key: `task.escalated:${t.id}` });
            await db().updateTable('tasks').set({ escalated_at: now }).where('id', '=', t.id).execute();
            told++;
        }
    }
    return told;
}

/** The active staff a task is for: the named person, else everyone in its role. */
async function assignees(clinicId: number, role: string | null, staffId: number | null): Promise<number[]> {
    if (staffId) return [staffId];
    if (!role) return [];
    const rows = await db().selectFrom('staff').select('id').where('clinic_id', '=', clinicId).where('role', '=', role).where('is_active', '=', 1).execute();
    return rows.map((r) => r.id);
}

/** «سارا» or «پذیرش» or «بدون مسئول», for the manager's line. */
async function whoLabel(clinicId: number, role: string | null, staffId: number | null): Promise<string> {
    if (staffId) {
        const s = await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select('u.name').where('s.id', '=', staffId).where('s.clinic_id', '=', clinicId).executeTakeFirst();
        if (s) return s.name;
    }
    return role && isRole(role) ? ROLES[role].label : 'بدون مسئول';
}

const dueLabel = (at: Date): string => jalaliLabel(localDate(at));
