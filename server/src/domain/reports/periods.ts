/**
 * A report's period said in words (decisions/0345): «امروز»، «این ماه»، «۱۲ ماه گذشته»… turned into days on the day
 * the report is opened, so a ready or saved report always shows the current period instead of the one it was
 * written on.
 *
 * Rules it guarantees: months and years are Jalali (the clinic's calendar), weeks start on Saturday; every
 * period ends today, except «امروز و فردا» which looks one day ahead for the desk's calls.
 * Never: read the database.
 */
import { addDays, fromJalali, toJalali, type IsoDate } from '../../lib/time.js';
import { bucketStart } from '../datasets/aggregate.js';
import type { DateRange } from '../datasets/types.js';

/** The periods a report may name, with their Persian labels, in the order a picker lists them. */
export const PERIOD_PRESETS = {
    today: 'امروز',
    today_tomorrow: 'امروز و فردا',
    last_30_days: '۳۰ روز گذشته',
    last_90_days: '۹۰ روز گذشته',
    last_12_weeks: '۱۲ هفتهٔ گذشته',
    this_month: 'این ماه',
    last_12_months: '۱۲ ماه گذشته',
    this_year: 'امسال',
} as const;
export type PeriodPreset = keyof typeof PERIOD_PRESETS;

/** Whether a string names a period. */
export const isPreset = (v: unknown): v is PeriodPreset => typeof v === 'string' && v in PERIOD_PRESETS;

/** The Jalali month `n` months before the one `day` is in, as its first day. */
function monthsBack(day: IsoDate, n: number): IsoDate {
    const j = toJalali(day);
    const index = j.jy * 12 + (j.jm - 1) - n;
    return fromJalali(Math.floor(index / 12), (index % 12) + 1, 1);
}

/** The days a period covers when opened on `today`. Pure. */
export function presetRange(preset: PeriodPreset, today: IsoDate): DateRange {
    switch (preset) {
        case 'today':
            return { from: today, to: today };
        case 'today_tomorrow':
            return { from: today, to: addDays(today, 1) };
        case 'last_30_days':
            return { from: addDays(today, -29), to: today };
        case 'last_90_days':
            return { from: addDays(today, -89), to: today };
        case 'last_12_weeks':
            return { from: addDays(bucketStart(today, 'week'), -7 * 11), to: today };
        case 'this_month':
            return { from: monthsBack(today, 0), to: today };
        case 'last_12_months':
            return { from: monthsBack(today, 11), to: today };
        case 'this_year':
            return { from: fromJalali(toJalali(today).jy, 1, 1), to: today };
    }
}
