/**
 * «انجام» that closes itself (decisions/0153): a task can name the clinic action that finishes it.
 * Its «انجام» button opens that action's page, and saving the action closes the open tasks waiting
 * for it, so nobody has to come back and tick the task.
 *
 * Rules:
 * - a clinic-wide action (closing the till, posting a count or a purchase) closes the clinic's open
 *   tasks waiting for it that are due by the end of the day it was about, never a later one (closing
 *   today's till does not close tomorrow's «بستن صندوق»);
 * - a patient action (recording a payment) closes only that patient's tasks waiting for it;
 * - closing is part of the action's own transaction when it has one: the task closes only if the
 *   action was saved;
 * - the person who saved the action is recorded as the one who did the task;
 * - the action closes the task whatever its checklist says: the action is the work.
 * Never: close a task of another clinic.
 */
import type { Conn } from '../../db/index.js';
import { addDays, localDate, zonedInstant, type IsoDate } from '../../lib/time.js';

/** The actions a task can wait for, with where «انجام» opens. `patient`: it is about one patient. */
export const DONE_WHEN = {
    till_closed: { label: 'بستن صندوق', link: '/payments/till', patient: false },
    stock_counted: { label: 'ثبت شمارش انبار', link: '/inventory/counts', patient: false },
    purchase_posted: { label: 'ثبت صورت‌حساب خرید', link: '/inventory/purchases', patient: false },
    payment_recorded: { label: 'ثبت دریافت از بیمار', link: null, patient: true },
} as const satisfies Record<string, { label: string; link: string | null; patient: boolean }>;
export type DoneWhen = keyof typeof DONE_WHEN;
export const isDoneWhen = (v: unknown): v is DoneWhen => typeof v === 'string' && v in DONE_WHEN;

/**
 * Where «انجام» takes the person: the task's own link, else its action's page, else the patient's
 * record for a patient's task, else nothing (the task page itself is the work).
 */
export function actionLink(t: { link: string | null; done_when: string | null; patient_id: number | null }): string | null {
    if (t.link) return t.link;
    const action = isDoneWhen(t.done_when) ? DONE_WHEN[t.done_when] : null;
    if (action?.link) return action.link;
    return t.patient_id ? `/patients/${t.patient_id}` : null;
}

/**
 * The words on the row's button that opens `actionLink` (decisions/0321): they say where it goes, since research on
 * non-expert users found a bare «انجام» beside the «انجام شد» tick read as one more way to close the task. The task's
 * action names its own page («بستن صندوق»); a link names the page it opens; null when the link is the task's own
 * page, which the title already opens. Pure.
 */
export function actionLabelOf(t: { id: number; done_when: string | null }, link: string): string | null {
    if (link === `/tasks/${t.id}`) return null;
    if (isDoneWhen(t.done_when) && DONE_WHEN[t.done_when].link === link) return DONE_WHEN[t.done_when].label;
    const path = link.split('?')[0];
    if (/^\/patients\/\d+\/plan$/.test(path)) return 'طرح درمان بیمار';
    if (/^\/patients\/\d+/.test(path)) return 'پروندهٔ بیمار';
    if (/^\/leads\/\d+/.test(path)) return 'صفحهٔ متقاضی';
    if (path.startsWith('/calendar')) return 'تقویم نوبت‌ها';
    if (path.startsWith('/inventory')) return 'انبار';
    if (path.startsWith('/payments')) return 'پرداخت‌ها';
    return 'صفحهٔ کار';
}

/** What the action was about: the patient for a patient action, the day for a clinic one (default today). */
export interface DoneScope {
    patientId?: number;
    day?: IsoDate;
    /** The user who saved the action. */
    by: number;
}

/**
 * Close the clinic's open tasks waiting for this action, in the caller's connection (its
 * transaction when it has one). Returns how many it closed. Throws Error for a patient action
 * without a patient, which would close every patient's task.
 */
export async function closeTasksOn(conn: Conn, clinicId: number, action: DoneWhen, scope: DoneScope): Promise<number> {
    if (DONE_WHEN[action].patient && !scope.patientId) throw new Error(`${action} needs a patient`);
    let q = conn.updateTable('tasks').set({ status: 'done', done_by: scope.by, done_at: new Date() }).where('clinic_id', '=', clinicId).where('status', '=', 'open').where('done_when', '=', action);
    if (scope.patientId) q = q.where('patient_id', '=', scope.patientId);
    else {
        const endOfDay = zonedInstant(addDays(scope.day ?? localDate(), 1), 0);
        q = q.where((eb) => eb.or([eb('due_at', 'is', null), eb('due_at', '<', endOfDay)]));
    }
    const r = await q.executeTakeFirst();
    return Number(r.numUpdatedRows ?? 0);
}
