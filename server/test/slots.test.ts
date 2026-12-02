import { describe, expect, it } from 'vitest';
import { checkPlacement, daySlots, type Booked, type DayInput } from '../src/domain/scheduling/slots.js';

const H = (h: number, m = 0) => h * 60 + m;
const bonding = { id: 3, duration: 75, buffer: 0, needsClinician: true, resourceKind: 'chair', isHeavy: true };
const adjust = { id: 5, duration: 20, buffer: 0, needsClinician: true, resourceKind: 'chair', isHeavy: false };

function day(over: Partial<DayInput> = {}): DayInput {
    return {
        type: adjust,
        clinicians: new Map([[1, [{ start: H(9), end: H(13) }, { start: H(16), end: H(20) }]]]),
        resources: [{ id: 10, hours: null }],
        blocks: [],
        booked: [],
        rules: [],
        earliest: 0,
        step: 15,
        ...over,
    };
}
const b = (id: number, start: number, dur: number, heavy = false, typeId = heavy ? 3 : 5): Booked => ({ id, typeId, clinicianId: 1, resourceId: 10, start, end: start + dur, buffer: 0, isHeavy: heavy });
const at = (start: number, dur = 20) => ({ start, end: start + dur, clinicianId: 1, resourceId: 10 });

describe('slot engine', () => {
    it('offers start times inside working hours only', () => {
        const r = daySlots(day());
        expect(r.slots[0].start).toBe(H(9));
        expect(r.slots.some((s) => s.start === H(13))).toBe(false);
        expect(r.slots.at(-1)!.start).toBe(H(19, 30));
    });

    it('never double-books the clinician or the chair', () => {
        const input = day({ booked: [b(1, H(10), 30)] });
        expect(checkPlacement(input, at(H(10, 15)))).toBe('busy');
        expect(checkPlacement(input, at(H(10, 30)))).toBeNull();
        expect(checkPlacement({ ...input, clinicians: new Map([[1, [{ start: H(9), end: H(13) }]], [2, [{ start: H(9), end: H(13) }]]]) }, { ...at(H(10, 15)), clinicianId: 2 })).toBe('no_resource');
    });

    it('respects blocks and the earliest allowed start', () => {
        expect(checkPlacement(day({ blocks: [{ ownerType: 'clinic', ownerId: null, start: H(9), end: H(11) }] }), at(H(10)))).toBe('blocked');
        expect(checkPlacement(day({ earliest: H(12) }), at(H(11)))).toBe('lead_time');
        expect(daySlots(day({ earliest: 1440 })).reasons).toEqual(['lead_time']);
    });

    it('caps a type per day and per session, and explains an empty day', () => {
        const rules = [{ kind: 'max_per_day' as const, typeId: 3, clinicianId: null, max: 3 }, { kind: 'max_per_session' as const, typeId: 3, clinicianId: null, max: 2 }];
        const morningFull = day({ type: bonding, rules, booked: [b(1, H(9), 75, true), b(2, H(11), 75, true)] });
        expect(checkPlacement(morningFull, at(H(16), 75))).toBeNull();
        const dayFull = { ...morningFull, booked: [...morningFull.booked, b(3, H(16), 75, true)] };
        expect(checkPlacement(dayFull, at(H(18), 75))).toBe('day_cap');
        const r = daySlots(dayFull);
        expect(r.slots).toEqual([]);
        expect(r.reasons[0]).toBe('day_cap');
        expect(checkPlacement(dayFull, at(H(18), 75), { ignoreCapacity: true })).toBeNull();
    });

    it('limits heavy visits back to back but allows them after a gap', () => {
        const rules = [{ kind: 'max_consecutive_heavy' as const, typeId: null, clinicianId: null, max: 2 }];
        const input = day({ type: bonding, rules, booked: [b(1, H(16), 75, true), b(2, H(17, 15), 75, true)] });
        expect(checkPlacement(input, at(H(18, 30), 75))).toBe('heavy_chain');
        const withGap = day({ type: bonding, rules, clinicians: new Map([[1, [{ start: H(9), end: H(21) }]]]), booked: input.booked });
        expect(checkPlacement(withGap, at(H(18, 50), 75))).toBeNull();
    });

    it('ignores the appointment being moved', () => {
        const input = day({ booked: [b(7, H(10), 20)], excludeId: 7 });
        expect(checkPlacement(input, at(H(10)))).toBeNull();
    });
});
