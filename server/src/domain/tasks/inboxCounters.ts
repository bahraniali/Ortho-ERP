/**
 * The counters at the top of «کارهای من» (decisions/0272, widened by decisions/0300, owner's go 2026-11-09): the
 * lists by nature (files without a record, receipts, messages not delivered), and since one inbox replaced three
 * menu items, «صندوق استثناها» and «تکمیل پرونده» as counts with a link to their own pages, and «سلامت داده» for
 * whoever oversees the clinic's work. The pages stay where they were; only their menu items went. Since decisions/0320
 * (one inbox, owner's go 2026-11-13) the patient app's waiting work is tasks (app/appTasks.ts) and the one thing of
 * «کارهای انجام‌نشده» that is not, ORTHO Lab plans waiting for the doctor, is a counter here too.
 *
 * Rules: each counter is shown only when it has something in it and only to whoever may open its page (the
 * queue's sources and the gaps are already each person's own); counts come from the same functions the pages use.
 * Never: change anything, or count another clinic's records.
 */
import { localDate, type IsoDate } from '../../lib/time.js';
import { exceptionCount, listCounters, type ListCounter } from '../completion/exceptions.js';
import { myGaps } from '../completion/gaps.js';
import type { AuthUser } from '../identity/users.js';
import { labModuleOn } from '../app/modules.js';
import { awaitingPlans } from '../lab/work.js';
import { dataHealthCount } from '../system/dataHealth.js';

/** A counter, or nothing when its count is zero. */
const counter = (c: ListCounter): ListCounter[] => (c.count > 0 ? [c] : []);

/**
 * This person's counters for «کارهای من», in the order they are worked: the queue, the records to complete, the
 * lists, then «سلامت داده». No side effects.
 */
export async function inboxCounters(user: AuthUser, today: IsoDate = localDate()): Promise<ListCounter[]> {
    const clinicId = user.clinic!.clinicId;
    const [exceptions, gaps, lists, health, plans] = await Promise.all([
        exceptionCount(user, today),
        myGaps(user, today).then((g) => g.gaps.length),
        listCounters(user, today),
        user.can('tasks.oversee') ? dataHealthCount(clinicId, today) : 0,
        // Asked of the lab only with its module on; a lab that does not answer counts none (awaitingPlans).
        labModuleOn(clinicId).then((on) => (on ? awaitingPlans(user).then((p) => p.length) : 0)),
    ]);
    return [
        ...counter({ key: 'exceptions', label: 'صندوق استثناها', count: exceptions, route: { name: 'exceptions' }, action: 'باز کردن' }),
        ...counter({ key: 'completion', label: 'تکمیل پرونده', count: gaps, route: { name: 'completion.index' }, action: 'تکمیل' }),
        ...lists,
        ...counter({ key: 'lab_plans', label: 'طرح لابراتوار منتظر تأیید', count: plans, route: { name: 'lab.orders' }, action: 'تصمیم' }),
        ...counter({ key: 'data_health', label: 'سلامت داده', count: health, route: { name: 'data_health' }, action: 'بررسی' }),
    ];
}
