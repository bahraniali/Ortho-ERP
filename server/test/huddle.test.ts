import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.js';
import { addStaff } from '../src/domain/clinic/setup.js';
import { morningHuddle, type HuddleItem } from '../src/domain/dashboard/huddle.js';
import { widgetContext, widgetData } from '../src/domain/dashboard/widgets.js';
import { createJob, moveJob } from '../src/domain/labwork/jobs.js';
import { saveLab, saveLabPrice } from '../src/domain/labwork/labs.js';
import { addDays, localDate, zonedInstant } from '../src/lib/time.js';
import { World, type Person } from './world.js';

/** The morning huddle on «خانه» (owner's ask 2026-11-15): today's counts from the records, per the person's permissions. */
describe('morning huddle', () => {
    let w: World;
    let doctor: Person;
    let doctorStaffId: number;
    const today = localDate();

    beforeAll(async () => {
        w = await World.build();
        await addStaff(await w.user(w.owner), { name: 'دکتر رضا موسوی', mobile: '09120000077', role: 'clinician' });
        const u = await db().selectFrom('users').select('id').where('mobile', '=', '09120000077').executeTakeFirstOrThrow();
        doctor = { id: u.id, mobile: '09120000077' };
        doctorStaffId = (await db().selectFrom('staff').select('id').where('user_id', '=', u.id).executeTakeFirstOrThrow()).id;
    });

    const huddleOf = async (p: Person) => (await morningHuddle(widgetContext(await w.user(p), true, today))).items;
    const byKey = (items: HuddleItem[]) => Object.fromEntries(items.map((i) => [i.key, i]));

    async function book(patient: number, minutes: number, status = 'confirmed', clinicianId: number | null = null, clinicId = w.clinicId) {
        const at = zonedInstant(today, minutes);
        await db().insertInto('appointments').values({ clinic_id: clinicId, patient_id: patient, appointment_type_id: await w.typeId('adjustment', clinicId), clinician_id: clinicianId, day: today, starts_at: at, ends_at: new Date(at.getTime() + 1800_000), status, source: 'staff' }).execute();
    }

    it('says nothing is waiting when the day is empty', async () => {
        expect(await huddleOf(w.reception)).toEqual([]);
    });

    it('counts today from the records and links each item to the list it counts', async () => {
        const owner = await w.user(w.owner);
        const owing = await w.patient();
        const returning = await w.patient();
        await book(owing, 9 * 60 + 30);
        await book(returning, 8 * 60 + 15);
        await book(await w.patient(), 11 * 60, 'cancelled_by_patient');
        await db().insertInto('visits').values({ clinic_id: w.clinicId, patient_id: returning, kind: 'walk_in', status: 'done', day: addDays(today, -30), arrived_at: zonedInstant(addDays(today, -30), 600) }).execute();
        await db().insertInto('patient_ledger').values({ clinic_id: w.clinicId, patient_id: owing, kind: 'charge', amount: 10_000_000, effect: 10_000_000, ref: 'test:owes', occurred_at: new Date() }).execute();
        // Someone who owes but does not come today is not counted (only today's patients' ledgers are summed).
        await db().insertInto('patient_ledger').values({ clinic_id: w.clinicId, patient_id: await w.patient(), kind: 'charge', amount: 5_000_000, effect: 5_000_000, ref: 'test:absent', occurred_at: new Date() }).execute();
        // Another clinic's day never counts.
        const elsewhere = await w.patient(w.otherClinicId);
        await book(elsewhere, 7 * 60, 'confirmed', null, w.otherClinicId);

        const lab = await saveLab(owner, null, { name: 'لابراتوار مهر', phone: '02144556677' });
        await saveLabPrice(owner, lab, null, { name: 'روکش', price: 5_000_000, turnaround_days: 5 });
        const price = (await db().selectFrom('dental_lab_prices').select('id').where('lab_id', '=', lab).executeTakeFirstOrThrow()).id;
        for (const due of [addDays(today, -2), today, addDays(today, 3)]) {
            const job = await createJob(owner, owing, { lab_id: lab, price_id: price, teeth: [36] });
            await moveJob(owner, job, { to: 'sent', confirm_unpaid: true });
            await db().updateTable('lab_jobs').set({ due_on: due, clinician_id: doctorStaffId }).where('id', '=', job).execute();
        }
        await db().insertInto('tasks').values({ clinic_id: w.clinicId, title: 'تماس با بیمار', assignee_role: 'reception' }).execute();
        await db().insertInto('tasks').values({ clinic_id: w.clinicId, title: 'کار مالی', assignee_role: 'finance' }).execute();

        const desk = byKey(await huddleOf(w.reception));
        expect(desk.appointments).toMatchObject({ count: 2, first: '08:15', route: { name: 'today' } });
        expect(desk.new_patients).toMatchObject({ count: 1, route: { name: 'today' } });
        expect(desk.debtors).toMatchObject({ count: 1, route: { name: 'patients.index', params: { filter: 'debt' } } });
        expect(desk.lab).toMatchObject({ count: 2, late: 1, route: { name: 'labwork.index', params: { filter: 'late' } } });
        expect(desk.tasks).toMatchObject({ count: 1, route: { name: 'tasks.index' } });

        // The assistant takes no money and has no debtors line.
        expect(byKey(await huddleOf(w.assistant)).debtors).toBeUndefined();
    });

    it('gives a doctor their own day and their own lab work', async () => {
        const mine = await w.patient();
        await book(mine, 10 * 60, 'confirmed', doctorStaffId);
        const items = byKey(await huddleOf(doctor));
        expect(items.appointments).toMatchObject({ count: 1, first: '10:00', route: { name: 'doctor_day' } });
        expect(items.new_patients).toMatchObject({ count: 1 });
        expect(items.lab).toMatchObject({ count: 2, late: 1 });
        expect(items.debtors).toBeUndefined();
        await db().updateTable('lab_jobs').set({ clinician_id: w.clinicianStaffId }).execute();
        expect(byKey(await huddleOf(doctor)).lab).toBeUndefined();
    });

    it('is a widget only where the full clinic is on', async () => {
        await expect(widgetData(widgetContext(await w.user(w.reception), false), 'huddle')).rejects.toMatchObject({ status: 403 });
        const res = await (await w.as(w.reception)).json('/dashboard/widgets/huddle');
        expect(res.status).toBe(200);
        expect(res.body.data.items.length).toBeGreaterThan(0);
    });
});
