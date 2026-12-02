/**
 * When a recurring task comes round (decisions/0151). Pure: days in, days out, in the clinic's
 * Jalali calendar, because a clinic in Iran pays rent on the 1st of «آذر», not of December.
 *
 * Rules:
 * - daily: every N days; with `workdays_only`, a day the clinic does not work moves to the next one
 *   it does (the working weekdays are passed in, read from the clinic's hours);
 * - weekly: the given weekday, every N weeks;
 * - monthly: the given Jalali day, every N months (12 = yearly); a shorter month gives its last day,
 *   so «روز ۳۱» means «آخر ماه»; with an anchor month, only months N apart from it count, so a
 *   yearly series anchored on «خرداد» first comes in the next «خرداد» (decisions/0155).
 * Never: read the database or the clock.
 */
import jalaali from 'jalaali-js';
import { addDays, fromJalali, toJalali, weekday, type IsoDate } from '../../lib/time.js';

/** How a series repeats. */
export interface Repeat {
    frequency: 'daily' | 'weekly' | 'monthly';
    every: number;
    weekday: number | null;
    month_day: number | null;
    /** For every N months: the Jalali month (1–12) the cycle runs on; none = from the first month. */
    anchor_month?: number | null;
    workdays_only: boolean;
}

export const FREQUENCIES = { daily: 'روزانه', weekly: 'هفتگی', monthly: 'ماهانه' } as const;

/** Friday: the weekend when a clinic recorded no hours at all. */
const FRIDAY = 5;

/** The working weekdays (0–6) from the weekdays that have hours; all but Friday when none do. */
export function workingWeekdays(withHours: number[]): Set<number> {
    return withHours.length ? new Set(withHours) : new Set([0, 1, 2, 3, 4, 6].filter((d) => d !== FRIDAY));
}

/** The first working day on or after `day` (at most a week later, so a clinic with no working day still moves on). */
function onWorkday(day: IsoDate, work: Set<number>): IsoDate {
    for (let i = 0; i < 7; i++) {
        const d = addDays(day, i);
        if (work.has(weekday(d))) return d;
    }
    return day;
}

/** The Jalali day `d` of the month `n` months after the one `day` is in, capped at that month's end. */
function jalaliMonthDay(day: IsoDate, n: number, d: number): IsoDate {
    const j = toJalali(day);
    const months = j.jy * 12 + (j.jm - 1) + n;
    const jy = Math.floor(months / 12);
    const jm = (months % 12) + 1;
    return fromJalali(jy, jm, Math.min(d, jalaali.jalaaliMonthLength(jy, jm)));
}

/** The first occurrence on or after `from`. */
export function firstOn(r: Repeat, from: IsoDate, work: Set<number>): IsoDate {
    if (r.frequency === 'daily') return r.workdays_only ? onWorkday(from, work) : from;
    if (r.frequency === 'weekly') {
        let d = from;
        while (weekday(d) !== (r.weekday ?? 6)) d = addDays(d, 1);
        return d;
    }
    for (let n = 0; ; n++) {
        const day = jalaliMonthDay(from, n, r.month_day ?? 1);
        if (day >= from && onCycle(r, day)) return day;
    }
}

/** Whether a day's Jalali month is on an anchored cycle (always, when there is no anchor). */
function onCycle(r: Repeat, day: IsoDate): boolean {
    if (!r.anchor_month || r.every <= 1) return true;
    const every = Math.min(r.every, 12);
    return (((toJalali(day).jm - r.anchor_month) % every) + every) % every === 0;
}

/** The occurrence after `day` (which was one). */
export function nextAfter(r: Repeat, day: IsoDate, work: Set<number>): IsoDate {
    const every = Math.max(1, r.every);
    if (r.frequency === 'daily') return firstOn(r, addDays(day, every), work);
    if (r.frequency === 'weekly') return addDays(day, 7 * every);
    return jalaliMonthDay(day, every, r.month_day ?? 1);
}

/**
 * The occurrence to make now and the one after it, given the stored next day and today (seen
 * `lead` days ahead). Null when nothing is due yet. Missed occurrences are skipped: the last one
 * that is due is made, so a worker that was down for a week does not make seven «بستن صندوق».
 */
export function dueOccurrence(r: Repeat, next: IsoDate, today: IsoDate, lead: number, work: Set<number>): { day: IsoDate; next: IsoDate } | null {
    const horizon = addDays(today, lead);
    if (next > horizon) return null;
    let day = next;
    let after = nextAfter(r, day, work);
    while (after <= horizon) {
        day = after;
        after = nextAfter(r, day, work);
    }
    return { day, next: after };
}
