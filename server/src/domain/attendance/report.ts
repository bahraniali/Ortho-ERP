/**
 * The monthly report of «حضور و غیاب» (decisions/0336): for each person of the clinic and each day of a Persian month,
 * the expected time (their weekly hours, or the clinic's when they have none; less the clinic's closed hours and
 * their leave), the worked time (punches paired in order: in, out, in, out), lateness, absence, overtime and a
 * missing clock-out. With Finto as the source, the days are Finto's own (attendance_days), not computed here.
 * Rules it guarantees: a day before attendance was first switched on counts only if it has punches (a device's log
 * reaches back); a voided punch never counts; an unpaired last punch counts no time and marks the day; a day
 * not over yet is never absent; lateness counts from the shift's start once it passes the clinic's grace.
 * Never: change a punch (corrections are punches.ts's), or read another clinic's people.
 */
import { db } from '../../db/index.js';
import { addDays, fromJalali, localDate, localMinutes, toJalali, weekday, zonedInstant } from '../../lib/time.js';
import type { DayState } from '../../../../shared/attendance.js';
import { attendanceSettings } from './settings.js';

/** A Persian month as `1405-08`. */
export type JalaliMonth = string;

/** The Persian month a day falls in. */
export const monthOf = (day: string): JalaliMonth => {
    const j = toJalali(day);
    return `${j.jy}-${String(j.jm).padStart(2, '0')}`;
};

/** The first day and the day after the last of a Persian month. */
export function monthRange(month: JalaliMonth): { from: string; until: string } {
    const [jy, jm] = month.split('-').map(Number) as [number, number];
    return { from: fromJalali(jy, jm, 1), until: jm === 12 ? fromJalali(jy + 1, 1, 1) : fromJalali(jy, jm + 1, 1) };
}

/** A span of minutes in a day. */
interface Span { start: number; end: number }

/** The minutes of `spans` not covered by `cuts`. */
function minus(spans: Span[], cuts: Span[]): Span[] {
    let out = spans;
    for (const c of cuts) out = out.flatMap((s) => (c.end <= s.start || c.start >= s.end ? [s] : [...(c.start > s.start ? [{ start: s.start, end: c.start }] : []), ...(c.end < s.end ? [{ start: c.end, end: s.end }] : [])]));
    return out;
}
const total = (spans: Span[]) => spans.reduce((n, s) => n + s.end - s.start, 0);

/** One person's day in the report. */
export interface ReportDay { day: string; state: DayState; expected_min: number; worked_min: number; late_min: number; overtime_min: number; punches: Array<{ id: number; at: Date; source: string; voided: boolean; reason: string | null; void_reason: string | null }> }

/** One person's month. */
export interface ReportPerson { staff_id: number; name: string; expected_min: number; worked_min: number; late_min: number; late_days: number; absent_days: number; leave_days: number; missing_days: number; overtime_min: number; days: ReportDay[] }

/** One person's day from their spans, blocks and punches. */
function dayOf(day: string, hours: Span[], cuts: Span[], leave: Span[], punches: ReportDay['punches'], graceMin: number, today: string, startedOn: string | null): ReportDay {
    const shift = minus(minus(hours, cuts), leave);
    const expected = total(shift);
    const valid = punches.filter((p) => !p.voided).map((p) => localMinutes(p.at));
    let worked = 0;
    for (let i = 0; i + 1 < valid.length; i += 2) worked += Math.max(0, valid[i + 1]! - valid[i]!);
    const first = valid[0];
    const lateBy = first !== undefined && shift.length ? first - shift[0]!.start : 0;
    const late = lateBy > graceMin ? lateBy : 0;
    const base = { day, expected_min: expected, worked_min: worked, late_min: late, overtime_min: Math.max(0, worked - expected), punches };
    if (day > today || (day === today && !valid.length)) return { ...base, state: 'future' };
    if (!valid.length && (!startedOn || day < startedOn)) return { ...base, expected_min: 0, state: 'before' };
    if (valid.length % 2 === 1 && day < today) return { ...base, state: 'missing' };
    if (!valid.length) {
        if (!hours.length) return { ...base, state: 'off' };
        if (!total(minus(hours, cuts))) return { ...base, state: 'closed' };
        if (!expected) return { ...base, state: 'leave' };
        return { ...base, state: 'absent' };
    }
    return { ...base, state: late ? 'late' : 'ok' };
}

/** The spans of a block on a day, in minutes. */
function clip(day: string, b: { starts_at: Date; ends_at: Date }): Span {
    const dayStart = zonedInstant(day, 0).getTime();
    const dayEnd = zonedInstant(addDays(day, 1), 0).getTime();
    return { start: Math.max(0, Math.round((b.starts_at.getTime() - dayStart) / 60_000)), end: Math.round((Math.min(b.ends_at.getTime(), dayEnd) - dayStart) / 60_000) };
}

/**
 * The month's report for the clinic's active people (or one person). Result: each person's days and totals, the days
 * of the month and the grace used. No side effects.
 */
export async function monthReport(clinicId: number, month: JalaliMonth, onlyStaffId: number | null = null, now = new Date()) {
    const { from, until } = monthRange(month);
    const today = localDate(now);
    const settings = await attendanceSettings(clinicId);
    let people = db().selectFrom('staff as s').innerJoin('users as u', 'u.id', 's.user_id').select(['s.id', 'u.name']).where('s.clinic_id', '=', clinicId).where('s.is_active', '=', 1);
    if (onlyStaffId) people = people.where('s.id', '=', onlyStaffId);
    const staff = await people.orderBy('u.name').execute();
    const hours = await db().selectFrom('working_hours').select(['owner_type', 'owner_id', 'weekday', 'start_min', 'end_min']).where('clinic_id', '=', clinicId).where('owner_type', 'in', ['clinic', 'staff']).execute();
    const [start, end] = [zonedInstant(from, 0), zonedInstant(until, 0)];
    const blocks = await db().selectFrom('schedule_blocks').select(['owner_type', 'owner_id', 'starts_at', 'ends_at']).where('clinic_id', '=', clinicId).where('owner_type', 'in', ['clinic', 'staff']).where('starts_at', '<', end).where('ends_at', '>', start).execute();
    if (settings.source === 'finto') return { month, from, until, grace_min: settings.grace_min, source: settings.source, people: await fintoPeople(clinicId, staff, days0(from, until), today) };
    const punches = await db().selectFrom('attendance_punches').select(['id', 'staff_id', 'at', 'source', 'voided_at', 'reason', 'void_reason']).where('clinic_id', '=', clinicId).where('staff_id', 'is not', null).where('at', '>=', start).where('at', '<', end).orderBy('at').orderBy('id').execute();
    const days = days0(from, until);

    const result: ReportPerson[] = staff.map((s) => {
        const own = hours.filter((h) => h.owner_type === 'staff' && h.owner_id === s.id);
        // Someone without hours of their own works the clinic's hours (a receptionist, an assistant).
        const weekly = own.length ? own : hours.filter((h) => h.owner_type === 'clinic');
        const personDays = days.map((day) => {
            const wd = weekday(day);
            const span = weekly.filter((h) => h.weekday === wd).map((h) => ({ start: h.start_min, end: h.end_min })).sort((a, b) => a.start - b.start);
            const dayStart = zonedInstant(day, 0).getTime();
            const dayEnd = zonedInstant(addDays(day, 1), 0).getTime();
            const on = (b: { starts_at: Date; ends_at: Date }) => b.starts_at.getTime() < dayEnd && b.ends_at.getTime() > dayStart;
            const cuts = blocks.filter((b) => b.owner_type === 'clinic' && on(b)).map((b) => clip(day, b));
            const leave = blocks.filter((b) => b.owner_type === 'staff' && b.owner_id === s.id && on(b)).map((b) => clip(day, b));
            const ps = punches.filter((p) => p.staff_id === s.id && p.at.getTime() >= dayStart && p.at.getTime() < dayEnd).map((p) => ({ id: p.id, at: p.at, source: p.source, voided: p.voided_at !== null, reason: p.reason, void_reason: p.void_reason }));
            return dayOf(day, span, cuts, leave, ps, settings.grace_min, today, settings.started_on);
        });
        return totals(s.id, s.name, personDays);
    });
    return { month, from, until, grace_min: settings.grace_min, source: settings.source, people: result };
}

/** The days from `from` up to (not including) `until`. */
function days0(from: string, until: string): string[] {
    const days: string[] = [];
    for (let d = from; d < until; d = addDays(d, 1)) days.push(d);
    return days;
}

/** A person's totals from their days. */
function totals(staffId: number, name: string, days: ReportDay[]): ReportPerson {
    const sum = (k: 'expected_min' | 'worked_min' | 'late_min' | 'overtime_min') => days.reduce((n, d) => n + d[k], 0);
    const count = (st: DayState) => days.filter((d) => d.state === st).length;
    return { staff_id: staffId, name, expected_min: sum('expected_min'), worked_min: sum('worked_min'), late_min: sum('late_min'), late_days: count('late'), absent_days: count('absent'), leave_days: count('leave'), missing_days: count('missing'), overtime_min: sum('overtime_min'), days };
}

/**
 * The month from the days Finto computed (finto.ts): Finto's shift time, presence, shortfall (as lateness), overtime,
 * leave, absence and holidays; a day Finto has not reported is `future` when still to come, else `off`.
 */
async function fintoPeople(clinicId: number, staff: Array<{ id: number; name: string }>, days: string[], today: string): Promise<ReportPerson[]> {
    const rows = days.length ? await db().selectFrom('attendance_days').selectAll().where('clinic_id', '=', clinicId).where('day', '>=', days[0]!).where('day', '<=', days.at(-1)!).execute() : [];
    return staff.map((s) => {
        const own = new Map(rows.filter((r) => r.staff_id === s.id).map((r) => [r.day, r]));
        const personDays = days.map((day): ReportDay => {
            const r = own.get(day);
            const base = { day, expected_min: r?.expected_min ?? 0, worked_min: r?.worked_min ?? 0, late_min: r?.short_min ?? 0, overtime_min: r?.overtime_min ?? 0, punches: [] };
            if (day > today || (day === today && !r?.worked_min)) return { ...base, state: 'future' };
            if (!r) return { ...base, state: 'off' };
            if (r.holiday && !r.worked_min) return { ...base, state: 'closed' };
            if (r.absent) return { ...base, state: 'absent' };
            if (r.leave_min && !r.worked_min) return { ...base, state: 'leave' };
            if (!r.expected_min && !r.worked_min) return { ...base, state: 'off' };
            return { ...base, state: r.short_min ? 'late' : 'ok' };
        });
        return totals(s.id, s.name, personDays);
    });
}
