/**
 * «کار همکاران» (decisions/0302, owner's go 2026-11-09, the review's «گزارش کار هر منشی وجود ندارد»): for the
 * manager, per person and per day or week, the calls they made and how they went, the visits they booked and the
 * follow-ups they let run late.
 *
 * Rules it guarantees:
 * - everything is read from records: a call is a `phone_calls` row the person placed or recorded (Telefonchy or the
 *   phone in hand, decisions/0139, 0300), a booking an appointment they made that was not a lapsed hold, a late
 *   follow-up a call task given to them (category «تماس») whose due time passed before it was done, counted on its
 *   due day; nothing is estimated (owner's rule);
 * - a day is a Tehran day; a week starts on Saturday, as the clinic's calendar;
 * - only people with something in the window are listed; «دیرشده الان» is the person's open late call tasks now.
 * Never: read call notes or anything sealed, or another clinic's rows.
 */
import { db } from '../../db/index.js';
import { addDays, localDate, weekday, zonedInstant, type IsoDate } from '../../lib/time.js';
import { CALL_RESULTS, UNREACHED_RESULTS, type CallResult } from '../../../../shared/callResults.js';

/** How the report groups days. */
export const ACTIVITY_PERIODS = { day: 'روزانه', week: 'هفتگی' } as const;
export type ActivityPeriod = keyof typeof ACTIVITY_PERIODS;

/** How far back each grouping reads: two weeks of days, two months of weeks. */
const SPAN: Record<ActivityPeriod, number> = { day: 14, week: 8 };

/** One person's work in one period. */
export interface ActivityCell {
    calls: number;
    /** Calls that reached the person called. */
    reached: number;
    /** Calls by result key (shared/callResults.ts); `none` for a call whose result was never recorded. */
    results: Record<string, number>;
    bookings: number;
    late_follow_ups: number;
}

/** One person's rows. */
export interface ActivityPerson {
    user_id: number;
    name: string;
    /** By period start (YYYY-MM-DD). */
    periods: Record<string, ActivityCell>;
    total: ActivityCell;
    /** Their open call tasks past due now. */
    late_now: number;
}

export interface StaffActivity {
    by: ActivityPeriod;
    /** Period starts, newest first. */
    periods: IsoDate[];
    people: ActivityPerson[];
    result_labels: Record<string, string>;
}

/** The Saturday that starts this day's week. Pure. */
export function weekStart(day: IsoDate): IsoDate {
    return addDays(day, -((weekday(day) + 1) % 7));
}

/** The period a moment falls in. Pure. */
export function periodOf(at: Date, by: ActivityPeriod): IsoDate {
    const day = localDate(at);
    return by === 'day' ? day : weekStart(day);
}

const emptyCell = (): ActivityCell => ({ calls: 0, reached: 0, results: {}, bookings: 0, late_follow_ups: 0 });

/**
 * The report for one clinic, by day (the last 14) or week (the last 8). `now` decides today and what is late.
 * No side effects.
 */
export async function staffActivity(clinicId: number, by: ActivityPeriod, now: Date = new Date()): Promise<StaffActivity> {
    const today = localDate(now);
    const first = by === 'day' ? addDays(today, -(SPAN.day - 1)) : addDays(weekStart(today), -7 * (SPAN.week - 1));
    const periods = Array.from({ length: SPAN[by] }, (_, i) => (by === 'day' ? addDays(today, -i) : addDays(weekStart(today), -7 * i)));
    const since = zonedInstant(first, 0);
    const [calls, bookings, late, lateNow, staff] = await Promise.all([
        db().selectFrom('phone_calls').select(['created_by', 'result', 'started_at']).where('clinic_id', '=', clinicId).where('direction', '=', 'out').where('created_by', 'is not', null).where('started_at', '>=', since).execute(),
        db().selectFrom('appointments').select(['created_by', 'created_at']).where('clinic_id', '=', clinicId).where('created_by', 'is not', null).where('created_at', '>=', since).where('status', 'not in', ['held', 'expired']).execute(),
        lateCallTasks(clinicId, since, now).execute(),
        lateCallTasks(clinicId, new Date(0), now).where('t.status', '=', 'open').execute(),
        db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['u.id', 'u.name']).where('s.clinic_id', '=', clinicId).execute(),
    ]);
    const people = new Map<number, ActivityPerson>();
    const person = (userId: number): ActivityPerson => {
        let p = people.get(userId);
        if (!p) {
            p = { user_id: userId, name: staff.find((s) => s.id === userId)?.name ?? '—', periods: {}, total: emptyCell(), late_now: 0 };
            people.set(userId, p);
        }
        return p;
    };
    const add = (userId: number, at: Date, change: (c: ActivityCell) => void) => {
        const p = person(userId);
        change((p.periods[periodOf(at, by)] ??= emptyCell()));
        change(p.total);
    };
    for (const c of calls) {
        const result = c.result ?? 'none';
        add(c.created_by!, c.started_at, (cell) => {
            cell.calls++;
            if (c.result && !UNREACHED_RESULTS.includes(c.result as CallResult)) cell.reached++;
            cell.results[result] = (cell.results[result] ?? 0) + 1;
        });
    }
    for (const b of bookings) add(b.created_by!, b.created_at, (cell) => cell.bookings++);
    for (const t of late) add(t.user_id, t.due_at!, (cell) => cell.late_follow_ups++);
    for (const t of lateNow) person(t.user_id).late_now++;
    return {
        by,
        periods,
        people: [...people.values()].sort((a, b) => b.total.calls - a.total.calls || a.name.localeCompare(b.name, 'fa')),
        result_labels: { ...CALL_RESULTS, none: 'بی‌نتیجه' },
    };
}

/**
 * Call tasks given to one person (through their staff row) that were due since `since` and ran late: still open
 * after their due time, or done after it.
 */
function lateCallTasks(clinicId: number, since: Date, now: Date) {
    return db()
        .selectFrom('tasks as t')
        .innerJoin('staff as s', 's.id', 't.assignee_staff_id')
        .select(['s.user_id', 't.due_at'])
        .where('t.clinic_id', '=', clinicId)
        .where('t.category', '=', 'call')
        .where('t.due_at', '>=', since)
        .where('t.due_at', '<', now)
        .where((eb) => eb.or([eb('t.status', '=', 'open'), eb.and([eb('t.status', '=', 'done'), eb('t.done_at', '>', eb.ref('t.due_at'))])]));
}
