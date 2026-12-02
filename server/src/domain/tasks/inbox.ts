/**
 * «کارهای من», the smart inbox (decisions/0272): the one list a person starts their day from. It reads two
 * sources only: the person's open tasks (process stages, booking tasks, no-show follow-ups, rule, data and
 * hand-written tasks all live in `tasks` since phase 2, decisions/0267) and the counters of the exception
 * queue's sources that are lists by nature (completion/exceptions.ts `listCounters`).
 *
 * Rules (owner's go 2026-11-08):
 * - who sees a task is `openTasks` with `mine`: their own, their role's pool and unassigned ones, even for an
 *   owner (the manager's «کارهای همه» shows everyone's), so the inbox never widens the task access rule;
 * - order is the "next action" rule: 1 clinical work due by today (the patient waits on a clinician: a treatment stage of
 *   a doctor or assistant, a colleague's referral, a problem reported in the app; decisions/0320, owner's go 2026-11-13:
 *   «ساده، ترتیب خودکار»), 2 overdue, 3 due today, 4 finance work (it holds a treatment stage until the money is in,
 *   decisions/0268), 5 the rest; inside a rank, earliest due first, undated last; nobody sets a priority by hand;
 * - every automatic task says why it was made («چون …», reasons.ts) and every row carries the results its category
 *   closes with (catalogue.ts TASK_RESULTS);
 * - every row has somewhere to go: its action link, else the task's own page; a call task also carries the
 *   number its «تماس» button dials (`phone`), so the call and its result happen on the row (decisions/0300).
 * Never: list notifications (they are news, not work), change a task, or show another clinic's task.
 */
import { db } from '../../db/index.js';
import { addDays, localDate, zonedInstant } from '../../lib/time.js';
import type { AuthUser } from '../identity/users.js';
import { resultsOf, type TaskKind } from './catalogue.js';
import { actionLabelOf, actionLink } from './doneWhen.js';
import { openTasks } from './tasks.js';

/** The inbox's ranks, in the order a person works them. */
export const INBOX_RANKS = ['clinical', 'overdue', 'today', 'finance', 'rest'] as const;
export type InboxRank = (typeof INBOX_RANKS)[number];

/** The fields of a task that decide its rank. */
interface Rankable {
    due_at: Date | null;
    category: string | null;
    done_when: string | null;
    source?: string;
    source_ref?: string | null;
    assignee_role?: string | null;
}

/** The roles whose treatment stages are clinical work. */
const CLINICAL_ROLES = new Set(['clinician', 'assistant']);

/** True for work a patient waits on a clinician for: a clinician's stage, a colleague's referral, an app report. */
function isClinical(t: Rankable): boolean {
    const ref = t.source_ref ?? '';
    if (/^incident:\d+$/.test(ref) || /^referral:\d+:colleague$/.test(ref)) return true;
    return t.source === 'process' && /^stage:\d+$/.test(ref) && CLINICAL_ROLES.has(t.assignee_role ?? '');
}

/**
 * Categories and actions that are finance's work before a stage can go on: collecting from the patient or a
 * payment to record (decisions/0268's advance holds the stage until it is paid; owner's go 2026-11-08).
 */
const FINANCE_CATEGORIES = new Set(['finance', 'collection']);

/**
 * A task's rank against `now` and the end of the clinic's today (Tehran): clinical work due by today, overdue, due
 * today, finance, the rest. Pure, so the order is tested without a database.
 */
export function rankOf(t: Rankable, now: Date, endOfToday: Date): InboxRank {
    if (isClinical(t) && (!t.due_at || t.due_at.getTime() < endOfToday.getTime())) return 'clinical';
    if (t.due_at && t.due_at.getTime() < now.getTime()) return 'overdue';
    if (t.due_at && t.due_at.getTime() < endOfToday.getTime()) return 'today';
    if ((t.category && FINANCE_CATEGORIES.has(t.category)) || t.done_when === 'payment_recorded') return 'finance';
    return 'rest';
}

const RANK_ORDER = Object.fromEntries(INBOX_RANKS.map((r, i) => [r, i])) as Record<InboxRank, number>;
const dueTime = (d: Date | null): number => (d ? d.getTime() : Number.POSITIVE_INFINITY);

/**
 * This person's inbox tasks, ranked and sorted, each with its rank, its work page (`action`: the
 * action link, else `/tasks/<id>`) and the words of the button that opens it (`action_label`, null when it is the
 * task's own page; decisions/0321), the results its category closes with (`results`, empty for a plain «انجام شد») and the name of the person it is assigned to (`assignee_name`, null for a
 * pool or an unassigned task). `kind` narrows to front- or back-office work. Reads only.
 */
export async function inboxTasks(user: AuthUser, kind: TaskKind | null = null, now: Date = new Date()) {
    const tasks = await openTasks(user, 200, { kind, mine: true });
    const endOfToday = zonedInstant(addDays(localDate(now), 1), 0);
    const names = await staffNames(user.clinic!.clinicId, tasks.map((t) => t.assignee_staff_id));
    return tasks
        .map((t) => ({ ...t, action: actionLink(t) ?? `/tasks/${t.id}` }))
        .map((t) => ({
            ...t,
            rank: rankOf(t, now, endOfToday),
            action_label: actionLabelOf(t, t.action),
            phone: phoneOf(t),
            results: resultsOf(t.category),
            assignee_name: t.assignee_staff_id ? (names.get(t.assignee_staff_id) ?? null) : null,
        }))
        .sort((a, b) => RANK_ORDER[a.rank] - RANK_ORDER[b.rank] || dueTime(a.due_at) - dueTime(b.due_at) || a.id - b.id);
}

/**
 * The number a row's «تماس» dials (decisions/0300): a call task's patient or enquirer, or the number of a
 * «تماس برگشتی» that names nobody; null for a task that is not about calling.
 */
export function phoneOf(t: { category: string | null; title: string; source_ref: string | null; patient_mobile: string | null; lead_mobile: string | null }): string | null {
    const callback = /^callback:(.+)$/.exec(t.source_ref ?? '');
    if (callback) return t.patient_mobile ?? t.lead_mobile ?? callback[1];
    const isCall = t.category === 'call' || t.title.startsWith('تماس') || /^(lead:\d+:follow|appt:\d+:no_show)$/.test(t.source_ref ?? '');
    return isCall ? (t.patient_mobile ?? t.lead_mobile) : null;
}

/** The names of the clinic's staff by id, for the assignee column. */
async function staffNames(clinicId: number, ids: Array<number | null>): Promise<Map<number, string>> {
    const wanted = [...new Set(ids.filter((id): id is number => !!id))];
    if (!wanted.length) return new Map();
    const rows = await db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.id', 'in', wanted).execute();
    return new Map(rows.map((r) => [r.id, r.name]));
}
