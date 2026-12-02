import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, fromJalali, jalaliLabel, localDate, localMinutes, toJalali, weekday, zonedInstant } from '../src/lib/time.js';

describe('clinic calendar arithmetic', () => {
    it('counts a visit window in real days and shows it in the Jalali calendar', () => {
        // Previous visit on 1 Ordibehesht 1405, next visit 30 to 45 days later.
        const base = fromJalali(1405, 2, 1);
        expect(jalaliLabel(addDays(base, 30))).toBe('31 اردیبهشت 1405');
        expect(jalaliLabel(addDays(base, 45))).toBe('15 خرداد 1405');
        expect(daysBetween(base, addDays(base, 45))).toBe(45);
    });

    it('turns a Tehran wall-clock time into UTC and back', () => {
        const at = zonedInstant('2026-10-24', 9 * 60 + 30);
        expect(at.toISOString()).toBe('2026-10-24T06:00:00.000Z');
        expect(localDate(at)).toBe('2026-10-24');
        expect(localMinutes(at)).toBe(570);
    });

    it('numbers weekdays from Sunday and converts Jalali dates both ways', () => {
        expect(weekday('2026-10-24')).toBe(6);
        const j = toJalali('2026-03-21');
        expect(j).toEqual({ jy: 1405, jm: 1, jd: 1 });
        expect(fromJalali(1405, 1, 1)).toBe('2026-03-21');
    });
});
