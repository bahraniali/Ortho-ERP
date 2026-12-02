import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { availability } from '../src/domain/scheduling/availability.js';
import { bookAppointment } from '../src/domain/scheduling/booking.js';
import { doctorsForType } from '../src/domain/scheduling/doctors.js';
import { ValidationError } from '../src/lib/errors.js';
import { nextWeekday, World } from './world.js';

let w: World;
let second: number;
beforeAll(async () => {
    w = await World.build();
    await addStaff((await w.user(w.owner))!, { name: 'دکتر رضا موسوی', mobile: '09120000077', role: 'clinician' });
    const u = await db().selectFrom('users').select('id').where('mobile', '=', '09120000077').executeTakeFirstOrThrow();
    second = (await db().selectFrom('staff').select('id').where('user_id', '=', u.id).where('clinic_id', '=', w.clinicId).executeTakeFirstOrThrow()).id;
    await db().updateTable('staff').set({ is_clinician: 1 }).where('id', '=', second).execute();
    const hours = await db().selectFrom('working_hours').select(['weekday', 'start_min', 'end_min']).where('clinic_id', '=', w.clinicId).where('owner_type', '=', 'staff').where('owner_id', '=', w.clinicianStaffId).execute();
    for (const h of hours) await db().insertInto('working_hours').values({ clinic_id: w.clinicId, owner_type: 'staff', owner_id: second, ...h }).execute();
});

describe('booking by doctor (decisions/0194)', () => {
    it('offers every doctor with hours for a type until a doctor is limited to other types', async () => {
        const consult = await w.typeId('consult');
        const bonding = await w.typeId('bonding');
        expect((await doctorsForType(w.clinicId, consult)).map((d) => d.id).sort()).toEqual([w.clinicianStaffId, second].sort());
        await db().insertInto('clinician_types').values({ clinic_id: w.clinicId, staff_id: second, appointment_type_id: consult }).execute();
        expect((await doctorsForType(w.clinicId, consult)).map((d) => d.id)).toContain(second);
        expect((await doctorsForType(w.clinicId, bonding)).map((d) => d.id)).toEqual([w.clinicianStaffId]);
    });

    it('shows only the chosen doctor’s free times and books that doctor', async () => {
        const reception = await w.user(w.reception);
        const consult = await w.typeId('consult');
        const day = nextWeekday(2);
        const [d] = await availability(w.clinicId, consult, day, day, { source: 'staff', clinicianId: second });
        expect(d.slots.length).toBeGreaterThan(0);
        expect(d.slots.every((s) => s.clinicianId === second)).toBe(true);
        const start = `${String(Math.floor(d.slots[0].start / 60)).padStart(2, '0')}:${String(d.slots[0].start % 60).padStart(2, '0')}`;
        const { id } = await bookAppointment(reception, { patient_id: await w.patient(), appointment_type_id: consult, day, start, clinician_id: second });
        const a = await db().selectFrom('appointments').select('clinician_id').where('id', '=', id).executeTakeFirstOrThrow();
        expect(a.clinician_id).toBe(second);
    });

    it('refuses a doctor for a type they do not take, with a plain reason', async () => {
        const reception = await w.user(w.reception);
        const bonding = await w.typeId('bonding');
        const day = nextWeekday(3);
        const [any] = await availability(w.clinicId, bonding, day, day, { source: 'staff' });
        expect(any.slots.every((s) => s.clinicianId !== second)).toBe(true);
        const e = await bookAppointment(reception, { patient_id: await w.patient(), appointment_type_id: bonding, day, start: '09:00', clinician_id: second }).then(() => null, (x) => x);
        expect(e).toBeInstanceOf(ValidationError);
        expect((e as ValidationError).errors.clinician_id).toMatch(/انجام نمی‌دهد/);
    });

    it('answers the booking sheet with the doctors and the stage’s treatment doctor first', async () => {
        const res = await (await w.as(w.reception)).json(`/calendar/doctors?type=${await w.typeId('consult')}`).expect(200);
        expect(res.body.doctors.map((d: { id: number }) => d.id)).toContain(second);
        expect(res.body.preferred).toBeNull();
    });
});
