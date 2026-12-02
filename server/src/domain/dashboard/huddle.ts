/**
 * The morning huddle at the top of «خانه» (owner's ask 2026-11-15): one strip of today's numbers the team
 * talks over before the first patient: how many visits and the first one's time, the patients who come for the
 * first time, those who come with something owed, lab work due back today or late, and the person's open tasks.
 *
 * Rules it guarantees:
 * - every number is one count on this clinic's records, read on each request (no stored or made-up figures);
 * - each line is computed only for whoever holds the permission of its subject and of the page it links to, so
 *   the strip never shows more than the person's own pages would;
 * - each line counts what its link lists: the visits and first visits are those of «امروز» (or «روز من» for a
 *   doctor, who counts only their own), the owing patients are the list's «بدهکار» rule, the lab work is the
 *   board's sent jobs, the tasks are «کارهای من»;
 * - a line whose count is zero is left out; the client says «همه چیز مرتب است» when none is left.
 * Never: write a record, open a patient's sealed fields, or name an amount.
 */
import { db } from '../../db/index.js';
import { hhmm, localMinutes } from '../../lib/time.js';
import { dueJobCounts } from '../labwork/board.js';
import { owingPatients } from '../patients/list.js';
import { OCCUPYING } from '../scheduling/types.js';
import { openCount } from '../tasks/tasks.js';
import type { WidgetContext } from './widgets.js';

/** What a huddle line is about; the client words it by this key. */
export type HuddleKey = 'appointments' | 'new_patients' | 'debtors' | 'lab' | 'tasks';

/** One line of the strip: its count, the list it opens, and for some lines one more fact. */
export interface HuddleItem {
    key: HuddleKey;
    count: number;
    route: { name: string; params?: Record<string, string> };
    /** `appointments`: the first visit's start, HH:mm in the clinic's time zone. */
    first?: string;
    /** `lab`: how many of the counted jobs are already past their day. */
    late?: number;
}

/** The lines this person may see, each with its count; nothing is read for a line they may not see. */
interface Line {
    key: HuddleKey;
    shown: (c: WidgetContext) => boolean;
    load: (c: WidgetContext) => Promise<Omit<HuddleItem, 'key'>>;
}

const clinicOf = (c: WidgetContext) => c.user.clinic!.clinicId;
/** A doctor whose role is the doctor's has «روز من»: their own visits and lab work, as their other cards (decisions/0239). */
const ownDay = (c: WidgetContext) => c.user.clinic!.role === 'clinician';
const takesMoney = (c: WidgetContext) => c.user.can('payments.record') || c.user.can('payments.review');
/** Where today's visits are listed for this person: «روز من» for a doctor who may open it, else «امروز». */
const dayRoute = (c: WidgetContext) => ({ name: ownDay(c) && c.user.can('clinical.draft') ? 'doctor_day' : 'today' });

/** Today's visits that hold their slot (the same as «نوبت‌های امروز»: neither cancelled nor expired), a doctor's own. */
function todaysVisits(c: WidgetContext) {
    let q = db().selectFrom('appointments as a').where('a.clinic_id', '=', clinicOf(c)).where('a.day', '=', c.today).where('a.status', 'in', OCCUPYING);
    if (ownDay(c)) q = q.where('a.clinician_id', '=', c.user.clinic!.staffId);
    return q;
}

async function visitsLine(c: WidgetContext) {
    const r = await todaysVisits(c).select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.min('a.starts_at').as('first')]).executeTakeFirst();
    const first = r?.first ? hhmm(localMinutes(new Date(r.first as Date))) : undefined;
    return { count: Number(r?.n ?? 0), first, route: dayRoute(c) };
}

/** Patients of today with no visit before today: the «اولین مراجعه» tag's rule (patientTags.ts). */
async function newPatientsLine(c: WidgetContext) {
    const r = await todaysVisits(c)
        .where(({ not, exists, selectFrom }) => not(exists(selectFrom('visits as v').select('v.id').whereRef('v.patient_id', '=', 'a.patient_id').where('v.clinic_id', '=', clinicOf(c)).where('v.day', '<', c.today).where('v.status', '!=', 'cancelled'))))
        .select((eb) => eb.fn.count<number>('a.patient_id').distinct().as('n'))
        .executeTakeFirst();
    return { count: Number(r?.n ?? 0), route: dayRoute(c) };
}

async function debtorsLine(c: WidgetContext) {
    const r = await todaysVisits(c).where('a.patient_id', 'in', owingPatients(clinicOf(c), todaysVisits(c).select('a.patient_id'))).select((eb) => eb.fn.count<number>('a.patient_id').distinct().as('n')).executeTakeFirst();
    return { count: Number(r?.n ?? 0), route: { name: 'patients.index', params: { filter: 'debt' } } };
}

async function labLine(c: WidgetContext) {
    const due = await dueJobCounts(clinicOf(c), c.today, ownDay(c) ? c.user.clinic!.staffId : undefined);
    // Late work first: the board's «دیرکرد» lists exactly those; with none late, «در لابراتوار» holds today's.
    return { ...due, route: { name: 'labwork.index', params: { filter: due.late ? 'late' : 'sent' } } };
}

async function tasksLine(c: WidgetContext) {
    return { count: await openCount(c.user), route: { name: 'tasks.index' } };
}

/** The strip's lines in the order the huddle runs through them. */
const LINES: Line[] = [
    { key: 'appointments', shown: (c) => c.user.can('appointments.view'), load: visitsLine },
    { key: 'new_patients', shown: (c) => c.user.can('appointments.view'), load: newPatientsLine },
    { key: 'debtors', shown: (c) => c.user.can('appointments.view') && c.user.can('patients.view') && takesMoney(c), load: debtorsLine },
    { key: 'lab', shown: (c) => c.user.can('labwork.manage'), load: labLine },
    { key: 'tasks', shown: (c) => c.user.can('tasks.view'), load: tasksLine },
];

/** True when this person may see at least one line, so the strip has something to say. Pure. */
export const huddleOpens = (c: WidgetContext): boolean => LINES.some((l) => l.shown(c));

/**
 * Today's huddle for this person: the lines they may see, one count each, those at zero left out. Every line
 * links to a route behind the full clinic (`needsModule('clinic')`), so the widget is only placed there.
 * No side effects.
 */
export async function morningHuddle(c: WidgetContext): Promise<{ items: HuddleItem[] }> {
    const lines = LINES.filter((l) => l.shown(c));
    const items = await Promise.all(lines.map(async (l): Promise<HuddleItem> => ({ key: l.key, ...(await l.load(c)) })));
    return { items: items.filter((i) => i.count > 0) };
}
