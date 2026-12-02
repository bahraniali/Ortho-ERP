import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addBlock, saveHours, weeklyHours } from '../src/domain/clinic/setup.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { visitsToMove } from '../src/domain/scheduling/toMove.js';
import { nextWeekday, World } from './world.js';

let w: World;
beforeAll(async () => {
    w = await World.build();
});

describe('visits to move (decisions/0196)', () => {
    it('lists a visit under a later leave without cancelling it, and one outside changed hours', async () => {
        const reception = await w.user(w.reception);
        const owner = await w.user(w.owner);
        const consult = await w.typeId('consult');
        const leaveDay = nextWeekday(1);
        const hoursDay = nextWeekday(2);
        const a = await bookAppointment(reception, { patient_id: await w.patient(), appointment_type_id: consult, day: leaveDay, start: '09:00', clinician_id: w.clinicianStaffId });
        const b = await bookAppointment(reception, { patient_id: await w.patient(), appointment_type_id: consult, day: hoursDay, start: '09:00', clinician_id: w.clinicianStaffId });
        expect(await visitsToMove(w.clinicId)).toEqual([]);

        await addBlock(owner, { owner_type: 'staff', owner_id: w.clinicianStaffId, from_day: leaveDay, to_day: leaveDay, reason: 'سمینار' });
        const wd = new Date(`${hoursDay}T12:00:00Z`).getUTCDay();
        const mine = (await weeklyHours(w.clinicId)).filter((h) => h.owner_type === 'staff' && h.owner_id === w.clinicianStaffId);
        await saveHours(owner, { owner_type: 'staff', owner_id: w.clinicianStaffId, rows: mine.filter((h) => h.weekday !== wd).map(({ weekday, start, end }) => ({ weekday, start, end })) });

        const list = await visitsToMove(w.clinicId);
        // The list runs by visit time; which weekday comes first depends on today's weekday.
        const expected: Array<[string, [number, string]]> = [[leaveDay, [a.id, 'leave']], [hoursDay, [b.id, 'off_hours']]];
        expect(list.map((v) => [v.id, v.reason])).toEqual(expected.sort(([x], [y]) => x.localeCompare(y)).map(([, row]) => row));
        const status = await db().selectFrom('appointments').select('status').where('id', '=', a.id).executeTakeFirstOrThrow();
        expect(status.status).toBe('confirmed');
    });
});
