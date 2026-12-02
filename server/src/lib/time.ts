/**
 * Calendar arithmetic in the clinic's wall clock. Stored instants are UTC; days are "YYYY-MM-DD"
 * strings in the clinic's zone, and times of day are minutes from midnight. Month lengths are
 * never assumed: windows are counted in real days and shown in the Jalali calendar.
 */
import jalaali from 'jalaali-js';
import { config } from '../config.js';

/** A day in the clinic's zone, as "YYYY-MM-DD". */
export type IsoDate = string;

const partsCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
    let f = partsCache.get(tz);
    if (!f) {
        f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
        partsCache.set(tz, f);
    }
    return f;
}

function wall(d: Date, tz: string) {
    const p = Object.fromEntries(fmt(tz).formatToParts(d).map((x) => [x.type, x.value]));
    return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second };
}

/** Minutes the zone is ahead of UTC at that instant. */
export function offsetMinutes(at: Date, tz = config.timezone): number {
    const w = wall(at, tz);
    const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s);
    return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

/** The clinic-local day of an instant. */
export function localDate(at: Date = new Date(), tz = config.timezone): IsoDate {
    const w = wall(at, tz);
    return `${w.y}-${String(w.m).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`;
}

/** Minutes since local midnight of an instant. */
export function localMinutes(at: Date, tz = config.timezone): number {
    const w = wall(at, tz);
    return w.h * 60 + w.min;
}

/** The UTC instant of a local day and minute-of-day. */
export function zonedInstant(day: IsoDate, minutes: number, tz = config.timezone): Date {
    const [y, m, d] = day.split('-').map(Number);
    const guess = new Date(Date.UTC(y, m - 1, d, 0, minutes));
    // Two passes settle the offset across a DST change (Tehran has none since 2022, other zones may).
    let t = guess.getTime() - offsetMinutes(guess, tz) * 60000;
    t = guess.getTime() - offsetMinutes(new Date(t), tz) * 60000;
    return new Date(t);
}

/** The clinic's days [from, to] as instants [start, end): from the start of `from` to the start of the day after `to`. */
export const dayRange = (from: IsoDate, to: IsoDate): readonly [Date, Date] => [zonedInstant(from, 0), zonedInstant(addDays(to, 1), 0)];

export function addDays(day: IsoDate, n: number): IsoDate {
    const [y, m, d] = day.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return t.toISOString().slice(0, 10);
}

/** The same day `n` months later; a day the month lacks becomes its last (31 Jan + 1 = 28/29 Feb). */
export function addMonths(day: IsoDate, n: number): IsoDate {
    const [y, m, d] = day.split('-').map(Number);
    const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
    const [ay, am, ad] = a.split('-').map(Number);
    const [by, bm, bd] = b.split('-').map(Number);
    return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

/** 0 = Sunday … 6 = Saturday (JavaScript's numbering; the Iranian week starts on 6). */
export function weekday(day: IsoDate): number {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isIsoDate(v: unknown): v is IsoDate {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const [y, m, d] = v.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export const JALALI_MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];

export function toJalali(day: IsoDate): { jy: number; jm: number; jd: number } {
    const [y, m, d] = day.split('-').map(Number);
    return jalaali.toJalaali(y, m, d);
}

export function fromJalali(jy: number, jm: number, jd: number): IsoDate {
    const g = jalaali.toGregorian(jy, jm, jd);
    return `${g.gy}-${String(g.gm).padStart(2, '0')}-${String(g.gd).padStart(2, '0')}`;
}

/** "31 اردیبهشت 1405" with Latin digits (the font renders Persian ones). */
export function jalaliLabel(day: IsoDate): string {
    const j = toJalali(day);
    return `${j.jd} ${JALALI_MONTHS[j.jm - 1]} ${j.jy}`;
}

/** "1405/02/31": the numeric Jalali date, padded so it sorts as text (accounting files and Excel exports). */
export function jalaliNumeric(day: IsoDate): string {
    const j = toJalali(day);
    return `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`;
}

export const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export function parseHhmm(v: unknown): number | null {
    if (typeof v !== 'string') return null;
    const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
    if (!m) return null;
    const h = +m[1], mi = +m[2];
    return h < 24 && mi < 60 ? h * 60 + mi : null;
}
