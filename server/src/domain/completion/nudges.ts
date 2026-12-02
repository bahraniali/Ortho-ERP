/**
 * The completion engine's reminders (phase 5.4, decisions/0085), run by the worker:
 * - end of day: after the clinic's hour, each doctor gets one task naming today's visits still without
 *   actions and today's sessions still unsigned;
 * - escalation: clinical gaps (unrecorded visits, unsigned sessions) older than the clinic's days go to
 *   the manager («مدیر مطب» role) as one task listing each doctor's count.
 *
 * Rules (owner's design 2026-10-27 «موتور تکمیل پرونده»: a nudge at the end of the day, escalation
 * after N days): policy `completion.reminders` sets the hour and the days and can switch both off;
 * gaps answered «مورد ندارد» / «بعداً» are not reminded; each reminder is sent once
 * (`completion_nudges`), and a new escalation only once the manager closed the last one.
 * Each reminder also reaches «اعلان‌ها» through the notification engine (events `completion.day_end`,
 * `completion.escalation`, decisions/0101), whose clinic rule decides who else hears of it.
 * Never: send an SMS or message (a task and a notification in the clinic only), or change a record
 * other than the task.
 */
import { db } from '../../db/index.js';
import { addDays, localDate, localMinutes, type IsoDate } from '../../lib/time.js';
import { notify } from '../notifications/notify.js';
import { policy } from '../policies/policies.js';
import { createTask } from '../tasks/tasks.js';
import { openGaps, type Gap } from './gaps.js';

const CLINICAL = new Set<Gap['type']>(['visit_unrecorded', 'session_unsigned']);
const fa = (n: number) => n.toLocaleString('fa-IR');

/** Clinical gaps with a doctor, counted per doctor and type. */
function perDoctor(gaps: Gap[]): Map<number, { visits: number; sessions: number }> {
    const out = new Map<number, { visits: number; sessions: number }>();
    for (const g of gaps) {
        if (!g.staff_id || !CLINICAL.has(g.type)) continue;
        const c = out.get(g.staff_id) ?? out.set(g.staff_id, { visits: 0, sessions: 0 }).get(g.staff_id)!;
        if (g.type === 'visit_unrecorded') c.visits++;
        else c.sessions++;
    }
    return out;
}

const countsInWords = (c: { visits: number; sessions: number }) => [c.visits && `${fa(c.visits)} ویزیت بدون کار درمانی`, c.sessions && `${fa(c.sessions)} جلسهٔ امضانشده`].filter(Boolean).join('، ');

/** Claim a reminder; true only for the first caller, so a reminder is never sent twice. */
async function claim(clinicId: number, kind: 'day_end' | 'escalation', staffId: number, day: IsoDate): Promise<boolean> {
    const r = await db().insertInto('completion_nudges').ignore().values({ clinic_id: clinicId, kind, staff_id: staffId, day }).executeTakeFirst();
    return Number(r.numInsertedOrUpdatedRows ?? 0) > 0;
}

const remember = (clinicId: number, kind: string, staffId: number, day: IsoDate, taskId: number) =>
    db().updateTable('completion_nudges').set({ task_id: taskId }).where('clinic_id', '=', clinicId).where('kind', '=', kind).where('staff_id', '=', staffId).where('day', '=', day).execute();

/**
 * Today's end-of-day tasks for a clinic. What is still open tomorrow is read as the gaps of
 * tomorrow, so today's unsigned sessions count too (a session is a gap only after its day).
 */
async function dayEnd(clinicId: number, today: IsoDate): Promise<number> {
    const tonight = (await openGaps(clinicId, addDays(today, 1))).filter((g) => g.day === today);
    let made = 0;
    for (const [staffId, counts] of perDoctor(tonight)) {
        if (!(await claim(clinicId, 'day_end', staffId, today))) continue;
        const taskId = await createTask({ clinicId, title: `تکمیل پروندهٔ امروز: ${countsInWords(counts)}`, body: 'از «تکمیل پرونده» ثبت یا امضا کنید.', staffId, dueAt: new Date(), source: 'completion' });
        await remember(clinicId, 'day_end', staffId, today, taskId);
        await notify({ clinicId, event: 'completion.day_end', words: { counts: countsInWords(counts) }, doctorStaffId: staffId, url: '/completion', key: `task:${taskId}` });
        made++;
    }
    return made;
}

/** Whether the clinic's last escalation task is still open, so a new one would only repeat it. */
async function escalationOpen(clinicId: number): Promise<boolean> {
    const last = await db()
        .selectFrom('completion_nudges as n')
        .leftJoin('tasks as t', 't.id', 'n.task_id')
        .select('t.status')
        .where('n.clinic_id', '=', clinicId)
        .where('n.kind', '=', 'escalation')
        .orderBy('n.day', 'desc')
        .executeTakeFirst();
    return last?.status === 'open';
}

/** The manager's task about clinical gaps older than `days`, when there are some and no such task is open. */
async function escalate(clinicId: number, today: IsoDate, days: number): Promise<number> {
    const cutoff = addDays(today, -days);
    const stale = perDoctor((await openGaps(clinicId, today)).filter((g) => g.day && g.day <= cutoff));
    if (!stale.size || (await escalationOpen(clinicId)) || !(await claim(clinicId, 'escalation', 0, today))) return 0;
    const names = new Map((await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.id', 'in', [...stale.keys()]).execute()).map((r) => [r.id, r.name]));
    const body = [...stale].map(([id, c]) => `${names.get(id) ?? 'پزشک'}: ${countsInWords(c)}`).join('\n');
    const taskId = await createTask({ clinicId, title: `نقص بالینیِ بیش از ${fa(days)} روز در پرونده‌ها`, body, role: 'owner', dueAt: new Date(), source: 'completion' });
    await remember(clinicId, 'escalation', 0, today, taskId);
    await notify({ clinicId, event: 'completion.escalation', words: { days: fa(days), doctors: fa(stale.size) }, body, url: '/tasks', key: `task:${taskId}` });
    return 1;
}

/**
 * The worker's step: for each active clinic with reminders on, past its hour, the end-of-day tasks
 * and the escalation. Result: how many tasks it made. Safe to repeat (each reminder is claimed once).
 * Side effects: tasks and notifications.
 */
export async function runCompletionNudges(now = new Date()): Promise<number> {
    const today = localDate(now);
    const clinics = await db().selectFrom('clinics').select('id').where('is_active', '=', 1).execute();
    let made = 0;
    for (const { id } of clinics) {
        const p = await policy(id, 'completion.reminders');
        if (p.mode === 'off' || localMinutes(now) < p.hour * 60) continue;
        made += (await dayEnd(id, today)) + (await escalate(id, today, p.escalate_days));
    }
    return made;
}
